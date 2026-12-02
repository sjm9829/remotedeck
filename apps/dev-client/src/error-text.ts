// Human-readable Korean error text for the UI (DOM-free, unit-tested).
//
// The SDK throws RemoteDeckApiError whose `message` keeps the legacy
// `${status} ${JSON.stringify(body)}` format (reconnect-policy classifies by
// it). This module turns those errors — and plain Errors carrying the same
// message shape (WS or other paths) — into sentences a person can read.

interface ApiErrorShape {
  status: number;
  code: string | null;
  serverMessage: string | null;
}

const CODE_TEXT: Record<string, string> = {
  auth_failed: '인증에 실패했습니다. 사용자 이름과 자격 증명을 확인해 주세요.',
  fingerprint_mismatch: '호스트 키가 저장된 값과 다릅니다. 서버가 바뀌었는지 확인해 주세요.',
  unreachable: '서버에 연결할 수 없습니다. 주소·포트·네트워크를 확인해 주세요.',
  timeout: '서버 응답이 없어 연결 시간이 초과되었습니다.',
  not_supported: '사용할 수 있는 자격 증명이 없습니다. 호스트 설정에서 자격 증명을 확인해 주세요.',
  invalid_credential: '사용할 수 있는 자격 증명이 없습니다. 호스트 설정에서 자격 증명을 확인해 주세요.',
  sftp_connect_failed: '파일(SFTP) 연결을 열지 못했습니다.',
  subsystem_failed: '파일(SFTP) 연결을 열지 못했습니다.',
  permission_denied: '권한이 없습니다.',
  no_such_file: '파일이나 폴더가 없습니다.',
  exists: '같은 이름이 이미 있습니다.',
  not_empty: '폴더가 비어 있지 않습니다.',
  not_a_directory: '폴더가 아닙니다.',
  not_a_file: '파일이 아닙니다.',
  outside_root: '허용되지 않는 경로입니다.',
  root_operation: '허용되지 않는 경로입니다.',
  invalid_path: '허용되지 않는 경로입니다.',
  invalid_root: '허용되지 않는 경로입니다.',
  session_closed: '세션이 이미 종료되었습니다.',
  session_not_found: '세션이 이미 종료되었습니다.',
  host_not_found: '호스트를 찾을 수 없습니다.',
  not_found: '대상을 찾을 수 없습니다.',
};

function apiErrorText(status: number, code: string | null, serverMessage: string | null): string {
  const mapped = code !== null ? CODE_TEXT[code] : undefined;
  if (mapped !== undefined) return mapped;
  if (code === 'conflict') return serverMessage ? `요청이 현재 상태와 맞지 않습니다: ${serverMessage}` : '요청이 현재 상태와 맞지 않습니다.';
  if (code === 'bad_request' || code === 'validation') return serverMessage ? `요청 값이 올바르지 않습니다: ${serverMessage}` : '요청 값이 올바르지 않습니다.';
  if (code === 'unauthorized' || status === 401) return '인증이 만료되었습니다. 페이지를 새로고침해 주세요.';
  return status >= 500 ? 'RemoteDeck 서버에 문제가 있습니다.' : '요청을 처리하지 못했습니다.';
}

/** Extract (status, code, serverMessage) from a RemoteDeckApiError-like object
 *  (instanceof or duck-typed) or from a plain Error whose message is
 *  `<status> <json body>`. */
function parseApiError(error: unknown): ApiErrorShape | null {
  const duck = error as { status?: unknown; code?: unknown; serverMessage?: unknown; name?: unknown } | null;
  if (duck !== null && typeof duck === 'object' && typeof duck.status === 'number') {
    return {
      status: duck.status,
      code: typeof duck.code === 'string' ? duck.code : null,
      serverMessage: typeof duck.serverMessage === 'string' ? duck.serverMessage : null,
    };
  }
  if (!(error instanceof Error)) return null;
  const match = /^(\d{3}) (\{.*\})$/.exec(error.message);
  if (!match) return null;
  let body: unknown = null;
  try { body = JSON.parse(match[2]); } catch { body = null; }
  const err = (body as { error?: { code?: unknown; message?: unknown } } | null)?.error;
  return {
    status: Number(match[1]),
    code: typeof err?.code === 'string' ? err.code : null,
    serverMessage: typeof err?.message === 'string' ? err.message : null,
  };
}

/** Human-readable Korean text for any error surfaced in the UI. */
export function describeError(error: unknown): string {
  const api = parseApiError(error);
  if (api) return `${apiErrorText(api.status, api.code, api.serverMessage)} (${api.status})`;
  if (error instanceof Error) {
    const message = error.message;
    if (message === 'upload network error') return '업로드 중 네트워크 오류가 났습니다.';
    if (message === 'upload aborted') return '업로드를 취소했습니다.';
    if (error instanceof TypeError && ['fetch', 'Failed to fetch', 'NetworkError', 'Load failed'].some((needle) => message.includes(needle))) {
      return '네트워크에 연결할 수 없습니다. 연결 상태를 확인해 주세요.';
    }
    return message;
  }
  return '알 수 없는 오류가 발생했습니다.';
}
