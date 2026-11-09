import { AppShell } from "@/components/jolda/app-shell";

/**
 * JOLDA — жолда, «в пути».
 * Одна страница, всё внутри. Демо-путь работает без сети и без ключей:
 * история «Худи из Иу» загружена сразу, кнопка «Посчитать полку»
 * считает локальным движком.
 */
export default function Home() {
  return <AppShell />;
}
