import React, { useEffect, useState } from 'react';
import { User } from 'lucide-react';

interface UserAvatarProps {
  src?: string | null;
  name?: string;
  sizeClass?: string;
  roundedClass?: string;
  className?: string;
}

function getInitials(name?: string): string {
  const clean = (name || '').trim();
  if (!clean) return '';
  const parts = clean.split(/\s+/).filter(Boolean);
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0] || ''}${parts[parts.length - 1][0] || ''}`.toUpperCase();
}

export const UserAvatar: React.FC<UserAvatarProps> = ({
  src,
  name,
  sizeClass = 'w-10 h-10',
  roundedClass = 'rounded-full',
  className = '',
}) => {
  const [imgError, setImgError] = useState(false);

  useEffect(() => {
    setImgError(false);
  }, [src]);

  const cleanSrc = (src || '').trim();
  const initials = getInitials(name);

  if (!cleanSrc || imgError) {
    return (
      <div
        className={`${sizeClass} ${roundedClass} bg-gradient-to-br from-zinc-800 to-emerald-950 text-emerald-300 border border-slate-200/80 flex items-center justify-center shrink-0 select-none overflow-hidden ${className}`}
        role="img"
        aria-label={name ? `Ảnh đại diện mặc định của ${name}` : 'Ảnh đại diện mặc định'}
      >
        {initials ? (
          <span className="font-extrabold text-[0.7em] tracking-tight leading-none">
            {initials}
          </span>
        ) : (
          <User className="w-1/2 h-1/2" strokeWidth={2} />
        )}
      </div>
    );
  }

  return (
    <img
      src={cleanSrc}
      alt={name ? `Ảnh đại diện của ${name}` : 'Ảnh đại diện'}
      referrerPolicy="no-referrer"
      onError={() => setImgError(true)}
      className={`${sizeClass} ${roundedClass} object-cover shrink-0 bg-zinc-900 ${className}`}
    />
  );
};
