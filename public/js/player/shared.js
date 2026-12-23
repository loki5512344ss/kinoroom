export function emit(onEvent, payload) {
  try {
    onEvent?.(payload);
  } catch (error) {
    console.error('[player]', error);
  }
}

export function wait(ms, message) {
  return new Promise((_, reject) => {
    setTimeout(() => reject(new Error(message)), ms);
  });
}
