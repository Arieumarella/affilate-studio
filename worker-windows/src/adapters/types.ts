import type { ClaimedJob, StudioApiClient } from '../api';
import type { WorkerConfig } from '../config';

export class AuthRequiredError extends Error {
  readonly code = 'AUTH_REQUIRED';

  constructor(message: string) {
    super(message);
    this.name = 'AuthRequiredError';
  }
}

export interface AdapterContext {
  config: WorkerConfig;
  api: StudioApiClient;
  shouldStopNow: () => boolean;
}

export interface WorkerAdapter {
  readonly name: string;
  handleResearch(job: ClaimedJob, ctx: AdapterContext): Promise<Record<string, unknown>>;
  handleGeminiPrompt(job: ClaimedJob, ctx: AdapterContext): Promise<Record<string, unknown>>;
  handleFlowRender(job: ClaimedJob, ctx: AdapterContext): Promise<Record<string, unknown>>;
}
