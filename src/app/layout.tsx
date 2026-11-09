import type { Metadata, Viewport } from "next";
import { Golos_Text, Unbounded } from "next/font/google";
import "./globals.css";
import { Toaster } from "@/components/ui/toaster";

/** Голос — весь интерфейс. Unbounded — полка и вордмарк. Оба с кириллицей. */
const golos = Golos_Text({
  variable: "--font-golos",
  subsets: ["latin", "cyrillic"],
  weight: ["400", "500", "600", "700"],
});

const unbounded = Unbounded({
  variable: "--font-unbounded",
  subsets: ["latin", "cyrillic"],
  weight: ["500", "600", "700", "800"],
});

export const metadata: Metadata = {
  title: "JOLDA — цена на полке до того, как фура тронется",
  description:
    "Шымкент, ноябрь 2026. Вставьте сообщение поставщика — увидите тенге за штуку на полке, какой коридор реально выигрывает, какой документ остановит фуру, и обещание клиенту на 48 часов. Цифры считает программа, которую можно проверить.",
  keywords: [
    "JOLDA",
    "жолда",
    "лендед кост",
    "таможня",
    "Казахстан",
    "Шымкент",
    "импорт",
    "ТН ВЭД",
    "полка",
  ],
  icons: { icon: "/jolda-icon.svg" },
  openGraph: {
    title: "JOLDA — цена на полке до того, как фура тронется",
    description:
      "Вставьте сообщение поставщика — увидите тенге за штуку на полке, коридор-победитель, документы, которые остановят фуру, и обещание клиенту на 48 часов. Модель читает, правила считают.",
    type: "website",
    locale: "ru_RU",
    siteName: "JOLDA",
  },
  twitter: {
    card: "summary",
    title: "JOLDA — цена на полке до того, как фура тронется",
    description:
      "Лендед-кост для импортёра из Шымкента: детерминированный движок, замороженные обещания, вскрытие счетов.",
  },
};

export const viewport: Viewport = {
  themeColor: "#f3efe4",
  width: "device-width",
  initialScale: 1,
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="ru" suppressHydrationWarning>
      <body className={`${golos.variable} ${unbounded.variable} antialiased`}>
        {children}
        <Toaster />
      </body>
    </html>
  );
}
