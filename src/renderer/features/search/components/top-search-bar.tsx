import { ChangeEvent, FormEvent, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation, useNavigate, useSearchParams } from 'react-router';

import styles from './top-search-bar.module.css';

import { Icon } from '/@/shared/components/icon/icon';

export const TopSearchBar = () => {
    const { t } = useTranslation();
    const navigate = useNavigate();
    const location = useLocation();
    const [searchParams] = useSearchParams();
    const inputRef = useRef<HTMLInputElement>(null);

    const isSearchRoute = location.pathname.startsWith('/search');
    const queryFromUrl = isSearchRoute ? searchParams.get('query') || '' : '';
    const [query, setQuery] = useState(queryFromUrl);

    useEffect(() => {
        if (location.pathname.startsWith('/search')) {
            setQuery(searchParams.get('query') || '');
        }
    }, [location.pathname, searchParams]);

    const executeSearch = (searchVal: string) => {
        const trimmed = searchVal.trim();
        if (trimmed) {
            navigate(`/search?query=${encodeURIComponent(trimmed)}`);
        } else if (isSearchRoute) {
            navigate('/search');
        }
    };

    const handleSubmit = (e?: FormEvent) => {
        if (e) e.preventDefault();
        executeSearch(query);
    };

    const handleChange = (e: ChangeEvent<HTMLInputElement>) => {
        const val = e.target.value;
        setQuery(val);
        if (isSearchRoute) {
            navigate(`/search?query=${encodeURIComponent(val)}`, { replace: true });
        }
    };

    const handleClear = () => {
        setQuery('');
        if (isSearchRoute) {
            navigate('/search', { replace: true });
        }
        inputRef.current?.focus();
    };

    return (
        <div className={styles.barWrapper}>
            <div className={styles.navButtonGroup}>
                <button
                    aria-label={t('common.back', 'Back')}
                    className={styles.navButton}
                    onClick={() => navigate(-1)}
                    title={t('common.back', 'Back')}
                    type="button"
                >
                    <Icon icon="arrowLeft" size="sm" />
                </button>
                <button
                    aria-label={t('common.forward', 'Forward')}
                    className={styles.navButton}
                    onClick={() => navigate(1)}
                    title={t('common.forward', 'Forward')}
                    type="button"
                >
                    <Icon icon="arrowRight" size="sm" />
                </button>
            </div>
            <form className={styles.container} onSubmit={handleSubmit} role="search">
                <div className={styles.searchWrapper}>
                    <span className={styles.iconWrapper}>
                        <Icon icon="search" size="sm" />
                    </span>
                    <input
                        className={styles.input}
                        onChange={handleChange}
                        onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                                handleSubmit(e);
                            }
                        }}
                        placeholder={t('common.searchPlaceholder', 'Search songs, albums, artists...')}
                        ref={inputRef}
                        spellCheck={false}
                        type="text"
                        value={query}
                    />
                    {query.length > 0 && (
                        <button
                            className={styles.clearButton}
                            onClick={handleClear}
                            tabIndex={-1}
                            title={t('common.clear', 'Clear')}
                            type="button"
                        >
                            <Icon icon="x" size="xs" />
                        </button>
                    )}
                </div>
            </form>
        </div>
    );
};
