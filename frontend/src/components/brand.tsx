import Image from "next/image";
import Link from "next/link";
import logo from "@/app/icon.svg";

export function Brand({ href = "/" }: { href?: string }) {
  return (
    <Link
      href={href}
      className="inline-flex shrink-0 items-center gap-2.5 max-[23rem]:gap-1.5"
    >
      <Image
        src={logo}
        width={38}
        height={38}
        alt=""
        className="max-[23rem]:size-8"
      />
      <span className="font-heading text-[1.7rem] leading-none font-bold tracking-tight max-[23rem]:text-[1.42rem] sm:text-3xl">
        PrepPilot <span className="text-copper italic">AI</span>
      </span>
    </Link>
  );
}
