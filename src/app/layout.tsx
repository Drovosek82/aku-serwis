import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";
import NavBar from "@/components/NavBar";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "BMS Monitor",
  description: "ESP32 Bridge Dashboard & BMS BLE Monitor",
  // Force redeploy -v2
  viewport: "width=device-width, initial-scale=1, maximum-scale=1",
  other: {
    "Cache-Control": "no-cache, no-store, must-revalidate",
    "Pragma": "no-cache",
    "Expires": "0",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="uk">
      <head>
        <script
          dangerouslySetInnerHTML={{
            __html: `
              // Clear all storage to prevent cached data
              try {
                localStorage.clear();
                sessionStorage.clear();
              } catch(e) {}
              
              // Add random nocache param to all links
              document.addEventListener('click', function(e) {
                const a = e.target.closest('a');
                if (a && a.href && !a.href.includes('nocache=')) {
                  const sep = a.href.includes('?') ? '&' : '?';
                  a.href = a.href + sep + 'nocache=' + Date.now();
                }
              });
              
              // Unregister service workers
              if ('serviceWorker' in navigator) {
                navigator.serviceWorker.getRegistrations().then(registrations => {
                  registrations.forEach(reg => reg.unregister());
                });
              }
              
              // Hard reload function (exposed globally)
              window.hardReload = function() {
                location.reload(true);
              };
            `,
          }}
        />
      </head>
      <body
        className={`${geistSans.variable} ${geistMono.variable} antialiased bg-gray-950 text-gray-100 min-h-screen`}
      >
        <NavBar />
        <main className="pb-20 md:pb-0 md:pt-16 min-h-screen">
          {children}
        </main>
      </body>
    </html>
  );
}
