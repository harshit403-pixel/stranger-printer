import './globals.css';
import { Analytics } from '@vercel/analytics/next';
export const metadata = {title:'Stranger Printer',description:'Receive a picture a stranger left, then leave one for the next person.'};
export default function Layout({children}) {return <html lang="en"><body>{children}<Analytics /></body></html>}
