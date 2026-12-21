import type { Metadata } from 'next';
import PcBuilderClient from './pc-builder-client';

export const metadata: Metadata = {
  title: 'PC Builder – build a compatible PC | Eshop',
  description: 'Choose a processor, motherboard, memory, graphics card and more. See live prices, compatibility checks and save or share your PC build.',
  alternates: { canonical: '/pc-builder' },
  openGraph: {
    type: 'website',
    url: '/pc-builder',
    title: 'PC Builder – build a compatible PC | Eshop',
    description: 'Pick your components, check compatibility, follow live prices and save your build.',
  },
};

export default function PcBuilderPage() {
  return <PcBuilderClient />;
}
