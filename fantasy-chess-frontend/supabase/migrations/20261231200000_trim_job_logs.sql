-- The two every-minute cron jobs log each run forever, and pg_net's response table
-- kept its size after its rows expired. Together they were most of the database.
-- Neither table holds game or account data.

SET lock_timeout = '10s';

TRUNCATE TABLE cron.job_run_details;
TRUNCATE TABLE net._http_response;

-- Keep three days of job history. Scheduling the same name again replaces the job.
SELECT cron.schedule(
  'trim-job-logs',
  '17 9 * * *',
  $$DELETE FROM cron.job_run_details WHERE start_time < now() - interval '3 days'$$
);

RESET lock_timeout;
