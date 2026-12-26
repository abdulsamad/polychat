/** The logo and name. Not a heading: each page names itself in its own h1. */
const Wordmark = () => (
  <span className="flex items-center gap-2 text-lg leading-6 font-semibold tracking-tight text-foreground max-[359px]:gap-1.5 max-[359px]:text-base lg:text-xl">
    <img src="/polychat-navbar.png" alt="" className="size-7" aria-hidden="true" />
    <span>
      <span className="font-mono text-(--color-primary)">Poly</span>Chat
    </span>
  </span>
);

export default Wordmark;
