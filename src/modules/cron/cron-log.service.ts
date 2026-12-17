import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { CronJobLog } from '../../database/entities/cron-job-log.entity';

/** Every scheduled job records one row here so failures are visible. */
@Injectable()
export class CronLogService {
  private readonly logger = new Logger(CronLogService.name);

  constructor(
    @InjectRepository(CronJobLog)
    private readonly logs: Repository<CronJobLog>,
  ) {}

  /**
   * Runs a job and writes its outcome. Errors are logged, never rethrown,
   * so one broken job cannot stop the scheduler.
   */
  async run(
    job_name: string,
    work: () => Promise<unknown>,
    triggered_by: string | null = null,
  ): Promise<void> {
    const started = Date.now();
    try {
      const saved = await this.logs.save(
        this.logs.create({ job_name, status: 'running', last_run_at: new Date(), triggered_by }),
      );
      const error_message = await work().then(
        () => null,
        (error: unknown) => String(error),
      );
      if (error_message) this.logger.error(`Cron job ${job_name} failed: ${error_message}`);
      await this.logs.update(saved.cz_cron_job_log_id, {
        status: error_message ? 'failed' : 'success',
        error_message,
        duration_ms: Date.now() - started,
        finished_at: new Date(),
      });
    } catch (error) {
      // The log table itself is unwritable (e.g. DB read-only); skip this run.
      this.logger.error(`Cron job ${job_name} not run: ${String(error)}`);
    }
  }
}
