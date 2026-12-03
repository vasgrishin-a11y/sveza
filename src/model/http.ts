/** Bound the complete response body read as well as the connection phase. */
export async function fetchText(
  url: string,
  timeoutMs = 30000,
): Promise<string> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, { signal: controller.signal });
    if (!response.ok)
      throw new Error(`Не удалось загрузить ${url}: HTTP ${response.status}`);
    const text = await response.text();
    if (
      response.headers.get("Content-Type")?.includes("text/html") ||
      /^\s*(?:\uFEFF)?\s*(?:<!doctype\s+html|<html[\s>])/i.test(text)
    )
      throw new Error(
        `Вместо данных ${url} сервер вернул HTML. Проверьте путь к файлам готовой сборки dist/.`,
      );
    return text;
  } catch (error) {
    if (controller.signal.aborted)
      throw new Error(
        `Истекло время загрузки ${url}. Проверьте соединение и повторите запуск.`,
      );
    throw error;
  } finally {
    clearTimeout(timer);
  }
}
