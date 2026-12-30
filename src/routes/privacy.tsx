import { createFileRoute } from '@tanstack/react-router'
import { Policy } from '../components/public-pages'

export const Route = createFileRoute('/privacy')({
  component: () => <Policy page="privacy" />,
})
