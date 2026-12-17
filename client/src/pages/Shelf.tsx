import { ChevronLeft, ChevronRight } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useRef, type ReactNode } from 'react';
import { useCopy } from '../cinema';
export default function Shelf({ title, to, children }: { title: string; to?: string; children: ReactNode }) {
    const el = useRef<HTMLDivElement>(null);
    const c = useCopy();
    return (
        <section className="shelf">
            <div className="row-head">
                <h2>{title}</h2>
                {to && (
                    <Link to={to}>
                        {c('查看全部', 'See all')}
                        <ChevronRight size={15} />
                    </Link>
                )}
                <div className="arrows">
                    {[-1, 1].map((n) => (
                        <button
                            key={n}
                            className="round"
                            aria-label={n < 0 ? c('向左', 'Back') : c('向右', 'Next')}
                            onClick={() => el.current?.scrollBy({ left: n * el.current.clientWidth * 0.85, behavior: 'smooth' })}
                        >
                            {n < 0 ? <ChevronLeft /> : <ChevronRight />}
                        </button>
                    ))}
                </div>
            </div>
            <div className="reel" ref={el}>
                {children}
            </div>
        </section>
    );
}
