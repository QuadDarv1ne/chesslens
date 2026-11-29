import type { Metadata, Viewport } from "next";
import { Inter } from "next/font/google";
import "./globals.css";
import { Toaster } from "@/components/ui/sonner";
import { ThemeProvider } from "next-themes";
import { ServiceWorkerRegister } from "@/components/ServiceWorkerRegister";

const inter = Inter({
  variable: "--font-geist-sans",
  subsets: ["latin", "cyrillic"],
});

const baseUrl = process.env.NEXT_PUBLIC_BASE_URL ?? 'https://chesslens-ru.fly.dev';

export const metadata: Metadata = {
  metadataBase: new URL(baseUrl),
  title: "ChessLens — анализ шахматных партий",
  description:
    "Разбор шахматных партий словами: Stockfish 19 в браузере, классификация ходов от бриллианта до зевка, график оценки, точность игроков и острота позиций. Импорт PGN, партий с lichess и chess.com. Светлая, тёмная, синяя, изумрудная и сепия-темы.",
  keywords: ["шахматы", "анализ партии", "Stockfish", "PGN", "lichess", "chess.com", "разбор ходов", "темы оформления"],
  alternates: { canonical: '/' },
  manifest: '/manifest.json',
  icons: {
    icon: [
      { url: '/icon.svg', type: 'image/svg+xml' },
      { url: '/icon-192.png', sizes: '192x192', type: 'image/png' },
      { url: '/icon-512.png', sizes: '512x512', type: 'image/png' },
    ],
    shortcut: '/icon-192.png',
    apple: '/icon-192.png',
  },
  // iOS Safari: поддержка standalone-PWA (скрывает браузерную панель, добавляет на домашний экран).
  formatDetection: { telephone: false },
  appleWebApp: {
    capable: true,
    statusBarStyle: 'black-translucent',
    title: 'ChessLens',
  },
  openGraph: {
    title: "ChessLens — анализ шахматных партий",
    description: "Движок в браузере, значки ходов, график оценки, точность игроков, пять тем оформления.",
    type: "website",
    url: '/',
    siteName: "ChessLens",
    locale: "ru_RU",
    images: [{ url: '/icon-512.png', width: 512, height: 512, alt: 'ChessLens' }],
  },
};

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: dark)", color: "#0b0d11" },
    { media: "(prefers-color-scheme: light)", color: "#fafafa" },
  ],
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="ru" suppressHydrationWarning>
      <body className={`${inter.variable} antialiased bg-background text-foreground`}>
        <ThemeProvider
          attribute="class"
          defaultTheme="dark"
          enableSystem
          themes={["light", "dark", "blue", "green", "sepia"]}
          disableTransitionOnChange
        >
          {children}
          <Toaster position="bottom-right" richColors />
          <ServiceWorkerRegister />
        </ThemeProvider>
      </body>
    </html>
  );
}
