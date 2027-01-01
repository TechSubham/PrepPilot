import Image from "next/image";
import Link from "next/link";
import logo from "@/app/icon.svg";

export function Brand() {
  return (
    <Link
      href="/"
      className="inline-flex shrink-0 items-center gap-2 text-xl sm:text-[23px] font-bold tracking-tight"
    >
      <Image src={logo} width={36} height={36} alt="" />
      <span>
        PrepPilot <span className="text-primary">AI</span>
      </span>
    </Link>
  );
}
