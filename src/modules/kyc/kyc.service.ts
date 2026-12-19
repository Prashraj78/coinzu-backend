import type { DevicePlatformType } from '../../database/entities/user-device.entity';
import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import {
  KycVerification,
  type KycStatus,
} from '../../database/entities/kyc-verification.entity';
import { CzKycErrorCodes } from '../../common/errors/error.constants';
import { toSkipTake } from '../../common/utils/pagination.util';
import {
  R2StorageExternal,
  UploadedFile,
} from '../../external/r2-storage.external';
import { SettingsService } from '../settings/settings.service';
import { SettingKeys } from '../settings/setting.keys';
import { UsersService } from '../users/users.service';
import { NotificationsService } from '../notifications/notifications.service';
import { ReferralRulesService } from '../referrals/referral-rules.service';
import { AttributionService } from '../attribution/attribution.service';
import {
  RekognitionFaceExternal,
  FaceCheckResult,
  FaceMatch,
} from '../../external/rekognition-face.external';

/** What the app is allowed to see. Score and raw response stay internal. */
const USER_FIELDS = {
  cz_kyc_verification_id: true,
  status: true,
  rejection_code: true,
  rejection_reason: true,
  selfie_url: true,
  reviewed_at: true,
  created_at: true,
} as const;

/** Sentence shown to the user for each automatic outcome. */
const OUTCOME_MESSAGE: Record<KycStatus, string> = {
  pending: 'Your photo is queued for checking.',
  verified: 'Your identity is verified. Withdrawals are unlocked.',
  manual_review:
    'Thanks — a team member is checking your photo. This usually takes a day.',
  rejected: 'We could not verify that photo. Please try again.',
};

const REJECTION_MESSAGE: Record<string, string> = {
  [CzKycErrorCodes.NO_FACE_DETECTED]:
    'We could not find a face in that photo. Please retake it in good light with your face clearly visible.',
  [CzKycErrorCodes.MULTIPLE_FACES_DETECTED]:
    'We found more than one face in that photo. Please retake it with only you in the frame.',
  [CzKycErrorCodes.DUPLICATE_FACE]:
    'This face is already verified on another account. Your account has been blocked for violating our one-account policy.',
};

@Injectable()
export class KycService {
  constructor(
    @InjectRepository(KycVerification)
    private readonly verifications: Repository<KycVerification>,
    private readonly face: RekognitionFaceExternal,
    private readonly r2Storage: R2StorageExternal,
    private readonly settingsService: SettingsService,
    private readonly usersService: UsersService,
    private readonly notificationsService: NotificationsService,
    private readonly referralRulesService: ReferralRulesService,
    private readonly attributionService: AttributionService,
  ) {}

  /** Admin surface only. The app reads `kyc_status` off `GET /api/users/me`. */
  async getStatus(user_id: string) {
    const [user, latest] = await Promise.all([
      this.usersService.getOrFail(user_id),
      this.verifications.findOne({
        where: { user_id },
        order: { created_at: 'DESC' },
        select: USER_FIELDS,
      }),
    ]);

    return {
      kyc_status: user.kyc_status,
      latest_attempt: latest ?? null,
      reason_code: latest?.rejection_code ?? null,
      reason: this.reasonText(latest),
      can_retry: user.kyc_status !== 'verified' && latest?.status !== 'pending',
    };
  }

  /**
   * Uploads the selfie, runs face detection, and decides on the spot.
   * A borderline score goes to a human instead of failing the user.
   */
  async submitSelfie(user_id: string, file: UploadedFile | undefined, platform: DevicePlatformType) {
    const [user, pending] = await Promise.all([
      this.usersService.getOrFail(user_id),
      this.verifications.findOne({
        where: { user_id, status: 'pending' },
        select: { cz_kyc_verification_id: true },
      }),
    ]);
    if (user.kyc_status === 'verified') {
      throw new BadRequestException({
        cz_error_code: CzKycErrorCodes.ALREADY_VERIFIED,
      });
    }
    if (pending) {
      throw new BadRequestException({
        cz_error_code: CzKycErrorCodes.REVIEW_IN_PROGRESS,
      });
    }

    const image = this.r2Storage.validateImage(file);
    const selfie_url = await this.r2Storage.upload('kyc', image);

    // Anything thrown here leaves no row and no status change, so the user is
    // exactly where they were and can simply try again.
    const [result, threshold, matchThreshold] = await Promise.all([
      this.face.detectFaces(image.buffer),
      this.confidenceThreshold(),
      this.faceMatchThreshold(),
    ]);

    // One real face is the precondition for the duplicate check — zero or many
    // faces can't be matched to anyone, so leave those to the normal rejection.
    // Exclude the submitter's own enrolled face(s) so a retry doesn't match
    // itself and mask a genuine duplicate on another account underneath it.
    // Only app accounts verifying from the app are checked; web sign-ups and selfies sent from the web skip it.
    // Their faces are still indexed below, so an app account reusing one is caught.
    if (result.face_count === 1 && user.signup_platform === 'app' && platform !== 'web') {
      const match = await this.face.searchFace(
        image.buffer,
        matchThreshold,
        user_id,
      );
      if (match && match.user_id !== user_id) {
        await this.blockForDuplicateFace(user_id, selfie_url, image.buffer, match);
      }
    }

    const rejection_code = this.rejectionCodeFor(result);
    const status = this.decideStatus(result, threshold, rejection_code);

    const row = this.verifications.create({
      user_id,
      selfie_url,
      rekognition_score: result.confidence,
      rekognition_response: result.raw,
      status,
      rejection_code,
      rejection_reason: rejection_code ? REJECTION_MESSAGE[rejection_code] : null,
      // An automatic pass is still a decision, with nobody behind it.
      reviewed_by: null,
      reviewed_at: status === 'pending' ? null : new Date(),
    });
    const saved = await this.verifications.save(row);

    await Promise.all([
      this.usersService.setKycStatus(user_id, status),
      this.notifyUser(user_id, status, saved.rejection_reason),
    ]);

    // Enrol the face so any later selfie matching it is caught as a duplicate.
    // Record whether it actually landed: a failure here, left untracked, drops
    // this user out of every future duplicate check. The backfill re-indexes
    // any verified row still marked face_indexed = false.
    if (status === 'verified') {
      await this.attributionService.track(user_id, 'kyc_verified');
      const indexed = await this.face.indexFace(image.buffer, user_id);
      if (indexed) {
        await this.verifications.update(
          { cz_kyc_verification_id: saved.cz_kyc_verification_id },
          { face_indexed: true },
        );
        saved.face_indexed = true;
      }
    }

    return {
      cz_kyc_verification_id: saved.cz_kyc_verification_id,
      kyc_status: status,
      status: saved.status,
      reason_code: saved.rejection_code,
      message: saved.rejection_reason ?? OUTCOME_MESSAGE[saved.status],
      selfie_url: saved.selfie_url,
      // The app reads its next move straight off this response.
      can_retry: status !== 'verified' && status !== 'pending',
      is_final: status === 'verified',
      submitted_at: saved.created_at,
    };
  }

  /** Zero or many faces means the photo cannot be judged at all. */
  private rejectionCodeFor(result: FaceCheckResult): string | null {
    if (result.face_count === 0) return CzKycErrorCodes.NO_FACE_DETECTED;
    if (result.face_count > 1) return CzKycErrorCodes.MULTIPLE_FACES_DETECTED;
    return null;
  }

  /**
   * One clear face above the threshold passes outright. One face that is
   * covered, blurry, blinking or just short of the threshold goes to a human —
   * we would rather look at it than turn a real user away.
   */
  private decideStatus(
    result: FaceCheckResult,
    threshold: number,
    rejection_code: string | null,
  ): KycStatus {
    if (rejection_code) return 'rejected';

    const clean =
      result.eyes_open &&
      !result.sunglasses &&
      !result.face_occluded &&
      result.sharp;

    if (result.confidence >= threshold && clean) return 'verified';
    return 'manual_review';
  }

  private async confidenceThreshold(): Promise<number> {
    return this.settingsService.getNumber(SettingKeys.KYC_CONFIDENCE_THRESHOLD);
  }

  private async faceMatchThreshold(): Promise<number> {
    return this.settingsService.getNumber(SettingKeys.KYC_FACE_MATCH_THRESHOLD);
  }

  /**
   * The selfie belongs to someone already verified on another account. We keep
   * a rejected row for the audit trail, block this account, then stop the
   * request — the original verified account is left untouched.
   */
  private async blockForDuplicateFace(
    user_id: string,
    selfie_url: string,
    image: Buffer,
    match: FaceMatch,
  ): Promise<never> {
    const reason = REJECTION_MESSAGE[CzKycErrorCodes.DUPLICATE_FACE];
    const row = this.verifications.create({
      user_id,
      selfie_url,
      rekognition_score: match.similarity,
      rekognition_response: {
        duplicate_of_user_id: match.user_id,
        similarity: match.similarity,
      },
      status: 'rejected',
      rejection_code: CzKycErrorCodes.DUPLICATE_FACE,
      rejection_reason: reason,
      reviewed_by: null,
      reviewed_at: new Date(),
    });

    await Promise.all([
      this.verifications.save(row),
      this.usersService.setKycStatus(user_id, 'rejected'),
      this.usersService.ban(user_id),
    ]);
    await this.notifyUser(user_id, 'rejected', reason);

    throw new BadRequestException({
      cz_error_code: CzKycErrorCodes.DUPLICATE_FACE,
    });
  }

  private reasonText(row?: KycVerification | null): string | null {
    if (!row || row.status !== 'rejected') return null;
    return row.rejection_reason ?? OUTCOME_MESSAGE.rejected;
  }

  /** Every attempt for one user, newest first. Admin surface only. */
  async listForUser(user_id: string, page?: number, limit?: number) {
    const { skip, take } = toSkipTake(page, limit);
    const [data, total] = await this.verifications.findAndCount({
      where: { user_id },
      order: { created_at: 'DESC' },
      select: USER_FIELDS,
      skip,
      take,
    });
    return { data, total };
  }

  private async notifyUser(
    user_id: string,
    status: KycStatus,
    reason: string | null,
  ): Promise<void> {
    if (status === 'verified') {
      await this.notificationsService.push(
        user_id,
        'Identity verified',
        'Your identity check passed. Withdrawals are now unlocked.',
      );
      // Pays the referrer if the admin put a reward on the KYC step.
      await this.referralRulesService.award(user_id, 'kyc_verified');
      return;
    }
    if (status === 'rejected') {
      await this.notificationsService.push(
        user_id,
        'Identity check rejected',
        reason ?? OUTCOME_MESSAGE.rejected,
      );
      return;
    }
    await this.notificationsService.push(
      user_id,
      'Identity check under review',
      OUTCOME_MESSAGE.manual_review,
    );
  }
}
