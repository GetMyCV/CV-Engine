import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Your CV questionnaire',
  description: 'Answer a few questions so we can write your CV.',
  robots: { index: false, follow: false },
};

export default function QuestionnaireLayout({ children }: { children: React.ReactNode }) {
  return children;
}
