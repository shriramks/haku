import ScreenLoading from '@/components/ScreenLoading'

export default function Loading() {
  return <ScreenLoading title="Stock" back={{ label: 'Portfolio', href: '/portfolio' }} centred />
}
