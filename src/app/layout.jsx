import '@/theme.scss';
import StoreProvider from '@/state/StoreProvider';

export const metadata = {
  title: 'Bitcoin Tracker | Kalshi Forecasts',
  description:
    'Live Bitcoin price forecasts, technical evidence and Kalshi settlement estimates for 15-minute contracts.',
  robots: { index: false, follow: false },
};

export default function RootLayout({ children }) {
  return (
    <html lang="en" data-bs-theme="dark">
      {/* Grammarly can add body attributes before hydration; child mismatches remain checked. */}
      <body suppressHydrationWarning>
        <StoreProvider>{children}</StoreProvider>
      </body>
    </html>
  );
}
