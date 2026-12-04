import ScreenLoading from '@/components/ScreenLoading'

export default function Loading() {
  return <ScreenLoading title="Mutual Fund" back={{ label: 'Portfolio', href: '/portfolio' }} centred />
}
