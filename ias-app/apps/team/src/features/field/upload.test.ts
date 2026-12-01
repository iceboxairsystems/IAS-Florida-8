// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { uploadJobPhotos } from './upload';

/** Records the headers of the one request uploadJobPhotos makes, then answers 201. */
class FakeXhr {
  static last: FakeXhr | null = null;
  headers: Record<string, string> = {};
  upload = { onprogress: null as ((event: ProgressEvent) => void) | null };
  status = 0;
  responseText = '';
  responseType = '';
  withCredentials = false;
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  ontimeout: (() => void) | null = null;
  onabort: (() => void) | null = null;
  method = '';
  url = '';
  constructor() {
    FakeXhr.last = this;
  }
  open(method: string, url: string) {
    this.method = method;
    this.url = url;
  }
  setRequestHeader(name: string, value: string) {
    this.headers[name] = value;
  }
  abort() {}
  send() {
    this.status = 201;
    this.responseText = JSON.stringify({ items: [] });
    queueMicrotask(() => this.onload?.());
  }
}

afterEach(() => {
  vi.unstubAllGlobals();
  window.localStorage.clear();
});

describe('uploadJobPhotos', () => {
  it('sends the app language as Accept-Language, like the api client', async () => {
    vi.stubGlobal('XMLHttpRequest', FakeXhr);
    window.localStorage.setItem('ias.language', 'es');
    const file = new File([new Uint8Array([1, 2, 3])], 'unit.jpg', { type: 'image/jpeg' });
    await expect(uploadJobPhotos('job-1', [file], {})).resolves.toEqual([]);
    expect(FakeXhr.last?.method).toBe('POST');
    expect(FakeXhr.last?.url).toContain('/team/jobs/job-1/photos');
    expect(FakeXhr.last?.headers).toMatchObject({ 'Accept-Language': 'es', 'X-Requested-With': 'ias-app' });

    window.localStorage.setItem('ias.language', 'en');
    await uploadJobPhotos('job-1', [file], {});
    expect(FakeXhr.last?.headers['Accept-Language']).toBe('en');
  });
});

describe('uploadJobPhotos errors', () => {
  it('reports a lost connection in the app language', async () => {
    class OfflineXhr extends FakeXhr {
      override send() {
        queueMicrotask(() => this.onerror?.());
      }
    }
    vi.stubGlobal('XMLHttpRequest', OfflineXhr);
    window.localStorage.setItem('ias.language', 'es');
    const file = new File([new Uint8Array([1])], 'unit.jpg', { type: 'image/jpeg' });
    await expect(uploadJobPhotos('job-1', [file], {})).rejects.toMatchObject({ status: 0, message: expect.stringMatching(/^Sin conexión/) });
  });
});
