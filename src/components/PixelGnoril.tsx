import React, { useEffect, useState } from 'react';
import Svg, { Path } from 'react-native-svg';

// Exact 20x10 pixel silhouette sampled from Gnoril's logo
const GNORIL_BODY_PATH =
  'M2 0h9v1h-9zM14 0h3v1h-3zM1 1h10v1h-10zM13 1h5v1h-5zM0 2h19v2h-19zM0 4h20v2h-20zM1 6h19v1h-19zM2 7h18v1h-18zM2 8h5v1h-5zM8 8h11v1h-11zM3 9h3v1h-3zM8 9h6v1h-6zM15 9h3v1h-3z';

interface PixelGnorilProps {
  size?: number;
  color: string;
  eyeColor: string;
}

export function PixelGnoril({ size = 32, color, eyeColor }: PixelGnorilProps) {
  const [blink, setBlink] = useState(false);

  useEffect(() => {
    let timeoutId: ReturnType<typeof setTimeout>;
    const scheduleBlink = () => {
      timeoutId = setTimeout(() => {
        setBlink(true);
        timeoutId = setTimeout(() => {
          setBlink(false);
          scheduleBlink();
        }, 130);
      }, 3200 + Math.random() * 3800);
    };
    scheduleBlink();
    return () => clearTimeout(timeoutId);
  }, []);

  return (
    <Svg
      viewBox="-1 -1 22 12"
      width={size}
      height={Math.round(size * 0.55)}
      accessibilityLabel="Gnoril mascot"
    >
      <Path d={GNORIL_BODY_PATH} fill={color} />
      {blink ? (
        <Path d="M7 5h2v1h-2zM12 5h2v1h-2z" fill={eyeColor} />
      ) : (
        <Path d="M7 4h1v2h-1zM12 4h1v2h-1z" fill={eyeColor} />
      )}
    </Svg>
  );
}
