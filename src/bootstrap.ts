// Catch failures in the entire application module graph, not just boot().
void import("./main").catch((error: unknown) => {
  window.dispatchEvent(
    new CustomEvent("inplan:boot-error", {
      detail:
        "Не удалось запустить приложение: " +
        (error instanceof Error ? error.message : String(error)) +
        ". Проверьте, что опубликована готовая сборка dist/.",
    }),
  );
});
