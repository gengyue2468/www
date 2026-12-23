export const DEV_BUILD_RESULT_PREFIX = "\x1eDEV_BUILD_RESULT ";

export interface DevBuildResultMessage {
  id: string;
  ok: boolean;
  error?: string;
}
