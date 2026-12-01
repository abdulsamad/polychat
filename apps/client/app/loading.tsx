import clsx from 'clsx';

interface LoadingProps {
  className?: React.HtmlHTMLAttributes<HTMLDivElement>['className'];
}

// The PolyChat mark breathing softly. The 144px app icon keeps it sharp at 56px on 2x screens.
const Loading = ({ className }: LoadingProps) => (
  <div
    className={clsx('flex h-[calc(100svh)] w-full items-center justify-center', className)}
    role="status">
    <img
      src="/144x144.png"
      alt=""
      width={56}
      height={56}
      className="size-14 animate-brand-pulse"
      aria-hidden="true"
    />
    <span className="sr-only">Loading PolyChat</span>
  </div>
);

export default Loading;
