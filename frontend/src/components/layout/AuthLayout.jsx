import { Outlet } from 'react-router-dom';

/** Centered card layout for login/registration (rendered inside MainLayout). */
export default function AuthLayout() {
  return (
    <div className="bg-gradient-to-b from-brand-50 to-slate-50">
      <div className="container-page flex justify-center py-14 sm:py-20">
        <div className="w-full max-w-md">
          <Outlet />
        </div>
      </div>
    </div>
  );
}
