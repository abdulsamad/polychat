/** Node has no FileReader. */
export const stubFileReader = () =>
  Object.assign(globalThis, {
    FileReader: class {
      result = '';
      error: unknown = null;
      onload?: () => void;
      onerror?: () => void;
      readAsDataURL(file: Blob) {
        file.arrayBuffer().then(
          (bytes) => {
            this.result = `data:${file.type || 'application/octet-stream'};base64,${Buffer.from(bytes).toString('base64')}`;
            this.onload?.();
          },
          (error: unknown) => {
            this.error = error;
            this.onerror?.();
          }
        );
      }
    },
  });
