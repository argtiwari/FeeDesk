import RegisterArt from "./register-art";
import Link from "next/link";
import Image from "next/image";

export default function Story() {
  return (
    <div className="login-story">
      <Link href="/" aria-label="MyFeeDesk homepage">
        <Image
          src="/brand/wordmark-dark.svg"
          alt="MyFeeDesk"
          width={200}
          height={31}
          priority
        />
      </Link>
      <div className="slogan">
        From registers to
        <br />
        <span>real-time clarity.</span>
      </div>
      <RegisterArt />
    </div>
  );
}
