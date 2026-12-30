import React from 'react';

interface Props {
    serie: (number | null)[];
}

/** Barras de consumo 24 h (máximo cada 30 min). null = barrita gris. */
const RedWifiSerie: React.FC<Props> = ({ serie }) => {
    const s = serie || [];
    const vals = s.map((x) => (x == null ? 0 : x));
    const mx = Math.max(1, ...vals);
    const w = 4;
    const g = 1.5;
    const width = s.length * (w + g);

    return (
        <svg
            className="my-2 block h-10 w-full"
            viewBox={`0 0 ${width} 40`}
            preserveAspectRatio="none"
            aria-hidden
        >
            {s.map((v, i) =>
                v == null ? (
                    <rect
                        key={i}
                        x={i * (w + g)}
                        y={38}
                        width={w}
                        height={2}
                        fill="#d1d5db"
                    />
                ) : (
                    <rect
                        key={i}
                        x={i * (w + g)}
                        y={40 - Math.max(2, (v / mx) * 40)}
                        width={w}
                        height={Math.max(2, (v / mx) * 40)}
                        rx={1}
                        fill="#dc2626"
                    />
                )
            )}
        </svg>
    );
};

export default RedWifiSerie;
