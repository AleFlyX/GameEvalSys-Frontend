import { fingerprint } from './fingerprint.js';

self.onmessage = async ({ data: { file, chunkSize } }) => {
  try {
    const result = await fingerprint(file, chunkSize, progress => self.postMessage({ progress }));
    self.postMessage(result);
  } catch {
    self.postMessage({ failed: true });
  }
};
