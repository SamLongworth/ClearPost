import { Brand } from "@/components/shell/Brand";

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-screen flex-col items-center gap-6 px-4 pt-24">
      <Brand height={28} />
      <div className="w-full max-w-[380px]">{children}</div>
    </div>
  );
}
