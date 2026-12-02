// Tests for the human-readable Korean error text mapping.

import { describe, it, expect } from 'vitest';
import { describeError } from '../error-text.js';

class RemoteDeckApiError extends Error {
  name = 'RemoteDeckApiError';
  constructor(public status: number, public code: string | null, public serverMessage: string | null) {
    super(`${status} ${JSON.stringify({ error: { code, message: serverMessage } })}`);
  }
}

describe('describeError - RemoteDeckApiError', () => {
  it('maps auth_failed', () => {
    expect(describeError(new RemoteDeckApiError(502, 'auth_failed', 'nope')))
      .toBe('인증에 실패했습니다. 사용자 이름과 자격 증명을 확인해 주세요. (502)');
  });

  it('maps fingerprint_mismatch', () => {
    expect(describeError(new RemoteDeckApiError(409, 'fingerprint_mismatch', null)))
      .toBe('호스트 키가 저장된 값과 다릅니다. 서버가 바뀌었는지 확인해 주세요. (409)');
  });

  it('maps unreachable', () => {
    expect(describeError(new RemoteDeckApiError(502, 'unreachable', null)))
      .toBe('서버에 연결할 수 없습니다. 주소·포트·네트워크를 확인해 주세요. (502)');
  });

  it('maps timeout', () => {
    expect(describeError(new RemoteDeckApiError(502, 'timeout', null)))
      .toBe('서버 응답이 없어 연결 시간이 초과되었습니다. (502)');
  });

  it('maps not_supported and invalid_credential', () => {
    for (const code of ['not_supported', 'invalid_credential']) {
      expect(describeError(new RemoteDeckApiError(400, code, null)))
        .toBe('사용할 수 있는 자격 증명이 없습니다. 호스트 설정에서 자격 증명을 확인해 주세요. (400)');
    }
  });

  it('maps sftp_connect_failed and subsystem_failed', () => {
    for (const code of ['sftp_connect_failed', 'subsystem_failed']) {
      expect(describeError(new RemoteDeckApiError(502, code, null)))
        .toBe('파일(SFTP) 연결을 열지 못했습니다. (502)');
    }
  });

  it('maps SFTP file-operation codes', () => {
    expect(describeError(new RemoteDeckApiError(403, 'permission_denied', null))).toBe('권한이 없습니다. (403)');
    expect(describeError(new RemoteDeckApiError(404, 'no_such_file', null))).toBe('파일이나 폴더가 없습니다. (404)');
    expect(describeError(new RemoteDeckApiError(409, 'exists', null))).toBe('같은 이름이 이미 있습니다. (409)');
    expect(describeError(new RemoteDeckApiError(409, 'not_empty', null))).toBe('폴더가 비어 있지 않습니다. (409)');
    expect(describeError(new RemoteDeckApiError(400, 'not_a_directory', null))).toBe('폴더가 아닙니다. (400)');
    expect(describeError(new RemoteDeckApiError(400, 'not_a_file', null))).toBe('파일이 아닙니다. (400)');
  });

  it('maps path-policy codes to one sentence', () => {
    for (const code of ['outside_root', 'root_operation', 'invalid_path', 'invalid_root']) {
      expect(describeError(new RemoteDeckApiError(400, code, null))).toBe('허용되지 않는 경로입니다. (400)');
    }
  });

  it('maps session_closed and session_not_found', () => {
    for (const code of ['session_closed', 'session_not_found']) {
      expect(describeError(new RemoteDeckApiError(409, code, null))).toBe('세션이 이미 종료되었습니다. (409)');
    }
  });

  it('maps host_not_found and not_found', () => {
    expect(describeError(new RemoteDeckApiError(404, 'host_not_found', null))).toBe('호스트를 찾을 수 없습니다. (404)');
    expect(describeError(new RemoteDeckApiError(404, 'not_found', null))).toBe('대상을 찾을 수 없습니다. (404)');
  });

  it('appends the server message for conflict when present', () => {
    expect(describeError(new RemoteDeckApiError(409, 'conflict', 'session is live')))
      .toBe('요청이 현재 상태와 맞지 않습니다: session is live (409)');
  });

  it('falls back to a plain conflict sentence', () => {
    expect(describeError(new RemoteDeckApiError(409, 'conflict', null)))
      .toBe('요청이 현재 상태와 맞지 않습니다. (409)');
  });

  it('appends the server message for bad_request and validation', () => {
    expect(describeError(new RemoteDeckApiError(400, 'bad_request', 'port required')))
      .toBe('요청 값이 올바르지 않습니다: port required (400)');
    expect(describeError(new RemoteDeckApiError(400, 'validation', null)))
      .toBe('요청 값이 올바르지 않습니다. (400)');
  });

  it('maps unauthorized code and 401 status to the expired-session sentence', () => {
    expect(describeError(new RemoteDeckApiError(401, 'unauthorized', 'Missing or invalid token')))
      .toBe('인증이 만료되었습니다. 페이지를 새로고침해 주세요. (401)');
    expect(describeError(new RemoteDeckApiError(401, null, null)))
      .toBe('인증이 만료되었습니다. 페이지를 새로고침해 주세요. (401)');
  });

  it('uses the server-problem sentence for unknown codes at 5xx', () => {
    expect(describeError(new RemoteDeckApiError(503, 'unavailable', 'overloaded')))
      .toBe('RemoteDeck 서버에 문제가 있습니다. (503)');
    expect(describeError(new RemoteDeckApiError(500, null, null)))
      .toBe('RemoteDeck 서버에 문제가 있습니다. (500)');
  });

  it('uses the generic sentence for unknown codes below 5xx', () => {
    expect(describeError(new RemoteDeckApiError(418, 'teapot', null)))
      .toBe('요청을 처리하지 못했습니다. (418)');
  });
});

describe('describeError - plain Error message parsing', () => {
  it('parses `<status> <json>` messages the same as structured errors', () => {
    expect(describeError(new Error('502 {"error":{"code":"unreachable","message":"kex failed"}}')))
      .toBe('서버에 연결할 수 없습니다. 주소·포트·네트워크를 확인해 주세요. (502)');
  });

  it('parses a `<status> <json>` 401 message', () => {
    expect(describeError(new Error('401 {"error":{"code":"unauthorized","message":"no token"}}')))
      .toBe('인증이 만료되었습니다. 페이지를 새로고침해 주세요. (401)');
  });

  it('parses a 5xx `<status> <json>` message with no structured code', () => {
    expect(describeError(new Error('500 {"unexpected":true}')))
      .toBe('RemoteDeck 서버에 문제가 있습니다. (500)');
  });

  it('ignores status-like messages that are not `<status> <json>`', () => {
    expect(describeError(new Error('404 x'))).toBe('404 x');
  });
});

describe('describeError - non-API errors', () => {
  it('maps fetch TypeErrors to the network sentence', () => {
    expect(describeError(new TypeError('Failed to fetch')))
      .toBe('네트워크에 연결할 수 없습니다. 연결 상태를 확인해 주세요.');
    expect(describeError(new TypeError('NetworkError when attempting to fetch resource')))
      .toBe('네트워크에 연결할 수 없습니다. 연결 상태를 확인해 주세요.');
    expect(describeError(new TypeError('Load failed')))
      .toBe('네트워크에 연결할 수 없습니다. 연결 상태를 확인해 주세요.');
  });

  it('maps upload network errors and aborts', () => {
    expect(describeError(new Error('upload network error'))).toBe('업로드 중 네트워크 오류가 났습니다.');
    expect(describeError(new Error('upload aborted'))).toBe('업로드를 취소했습니다.');
  });

  it('passes other Error messages through unchanged', () => {
    const message = '자격 증명을 입력해 주세요.';
    expect(describeError(new Error(message))).toBe(message);
  });

  it('uses a fallback for non-Error values', () => {
    expect(describeError(undefined)).toBe('알 수 없는 오류가 발생했습니다.');
    expect(describeError('boom')).toBe('알 수 없는 오류가 발생했습니다.');
    expect(describeError(null)).toBe('알 수 없는 오류가 발생했습니다.');
  });

  it('recognizes duck-typed API errors without instanceof', () => {
    const duck = { status: 502, code: 'unreachable', serverMessage: null, message: '502 {}' };
    expect(describeError(duck)).toBe('서버에 연결할 수 없습니다. 주소·포트·네트워크를 확인해 주세요. (502)');
  });
});
