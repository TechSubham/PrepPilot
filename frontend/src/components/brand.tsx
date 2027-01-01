import Image from "next/image";
import Link from "next/link";
import logo from "./brand-mark.svg";

export function Brand({ href = "/" }: { href?: string }) {
  return (
    <Link
      href={href}
      aria-label="PrepPilot"
      className="inline-flex shrink-0 items-center gap-1.5 sm:gap-2.5"
    >
      <Image
        src={logo}
        width={68}
        height={44}
        alt=""
        className="h-auto w-13 max-[24rem]:w-10 sm:w-17"
      />
      <span className="font-heading text-2xl leading-none font-bold tracking-tight text-[#281c15] max-[24rem]:text-xl sm:text-3xl">
        <span className="text-[#b5523d]">Prep</span>Pilot
      </span>
    </Link>
  );
}
