export async function parseApiJson<T>(response: Response, fallbackError: string): Promise<T> {
  if (typeof response.text === 'function') {
    const rawText = await response.text();
    if (!rawText.trim()) {
      if (!response.ok) {
        if (response.status >= 500) {
          throw new Error(
            `Unable to reach the PulseWorks API (HTTP ${response.status}). Make sure the backend server is running.`,
          );
        }
        throw new Error(`${fallbackError} (HTTP ${response.status})`);
      }
      throw new Error('The API returned an empty response.');
    }

    try {
      return JSON.parse(rawText) as T;
    } catch (error) {
      throw new Error(
        !response.ok
          ? `${fallbackError} (HTTP ${response.status})`
          : 'The API returned an invalid JSON response.',
        { cause: error },
      );
    }
  }

  try {
    return (await response.json()) as T;
  } catch (error) {
    throw new Error(
      !response.ok
        ? `${fallbackError} (HTTP ${response.status ?? 'error'})`
        : 'The API returned an invalid JSON response.',
      { cause: error },
    );
  }
}
