export function LoadingRows({ count = 3 }: { count?: number }) {
  return (
    <div className="m-skeletons" aria-label="加载中">
      {Array.from({ length: count }, (_, index) => (
        <span key={index} />
      ))}
    </div>
  );
}
