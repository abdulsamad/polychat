const Typing = () => (
  <div className="max-w-[60px]" role="status">
    <div className="flex h-6 items-center justify-center gap-1" aria-hidden="true">
      <div className="size-1.5 animate-typing rounded-full bg-primary"></div>
      <div className="size-1.5 animate-typing rounded-full bg-primary [animation-delay:150ms]"></div>
      <div className="size-1.5 animate-typing rounded-full bg-primary [animation-delay:300ms]"></div>
    </div>
    <span className="sr-only">Writing a reply</span>
  </div>
);

export default Typing;
