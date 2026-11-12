import { Suspense } from 'react';
import { ForgotForm } from './ForgotForm';

export const metadata = { title: 'Forgot password' };

export default function ForgotPage() {
  return (
    <Suspense>
      <ForgotForm />
    </Suspense>
  );
}
