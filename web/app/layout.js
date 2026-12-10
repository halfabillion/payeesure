import './globals.css';
import { Web3Provider } from '@/lib/web3.js';
import Shell from '@/components/Shell.js';

export const metadata = {
  title: 'PayeeSure — Confirmation of Payee for tUSD8 on QDay Aevum',
  description: 'Invoices that will not silently pay the wrong person.',
};

export default function RootLayout({ children }) {
  return (
    <html lang="en-GB">
      <body>
        <Web3Provider>
          <Shell>{children}</Shell>
        </Web3Provider>
      </body>
    </html>
  );
}
