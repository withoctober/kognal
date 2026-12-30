import { createFileRoute } from '@tanstack/react-router'
import { Home } from '../components/public-pages'

export const Route = createFileRoute('/')({
  component: () => <Home />,
})
