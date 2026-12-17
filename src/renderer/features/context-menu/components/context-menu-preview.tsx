import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import styles from './context-menu-preview.module.css';

import { useEchoArtistCover } from '/@/renderer/api/echo/echo-controller';
import { SERVER_ID_ECHO } from '/@/renderer/api/echo/echo-data-adapter';
import { useItemImageUrl } from '/@/renderer/components/item-image/item-image';
import { EchoPlaylistCollage } from '/@/renderer/features/shared/components/echo-library-items';
import { useImagePlaceholderPriority } from '/@/renderer/store';
import { Icon } from '/@/shared/components/icon/icon';
import { Text } from '/@/shared/components/text/text';
import { useImageHashUrl } from '/@/shared/hooks/use-image-hash-url';
import { LibraryItem } from '/@/shared/types/domain-types';

interface ContextMenuPreviewProps {
    items: unknown[];
    itemType?: LibraryItem;
}

const getItemName = (item: unknown): string => {
    if (item && typeof item === 'object') {
        if ('name' in item && typeof item.name === 'string') {
            return item.name;
        }
        if ('title' in item && typeof item.title === 'string') {
            return item.title;
        }
    }
    return 'Item';
};

export const ContextMenuPreview = ({ items, itemType }: ContextMenuPreviewProps) => {
    const { t } = useTranslation();
    const itemCount = items.length;
    const firstItem = items[0] as
        | undefined
        | {
              _serverId?: string;
              blurHash?: null | string;
              coverCollageUrls?: string[];
              dominantColor?: null | string;
              id?: string;
              imageId?: null | string;
              imageUrl?: null | string;
              name?: string;
              thumbHash?: null | string;
              title?: string;
              uploadedImage?: string;
          };
    const itemName = firstItem ? getItemName(firstItem) : 'Item';
    const isMultiple = itemCount > 1;
    const isArtistType = itemType === LibraryItem.ALBUM_ARTIST || itemType === LibraryItem.ARTIST;
    const isEchoServer = firstItem?._serverId === SERVER_ID_ECHO;

    const imageUrl = useItemImageUrl({
        id: firstItem?.imageId || undefined,
        imageUrl: firstItem?.imageUrl,
        itemType: itemType || LibraryItem.SONG,
        serverId: firstItem?._serverId,
        type: 'table',
    });
    const echoArtistCover = useEchoArtistCover(
        isArtistType && isEchoServer && firstItem ? firstItem : null,
    );
    const resolvedSrc =
        (isArtistType && isEchoServer ? echoArtistCover || imageUrl : imageUrl) || undefined;
    const [failedSrc, setFailedSrc] = useState<null | string>(null);

    const collageUrls =
        itemType === LibraryItem.PLAYLIST &&
        !firstItem?.uploadedImage &&
        firstItem?.coverCollageUrls &&
        firstItem.coverCollageUrls.length >= 4
            ? firstItem.coverCollageUrls
            : undefined;
    const showImage = Boolean(resolvedSrc && failedSrc !== resolvedSrc);

    const imagePlaceholderPriority = useImagePlaceholderPriority();
    const hashUrl = useImageHashUrl(
        firstItem?.thumbHash,
        firstItem?.blurHash,
        firstItem?.dominantColor,
        imagePlaceholderPriority,
    );

    if (itemCount === 0) {
        return null;
    }

    const shapeClass = isArtistType ? styles.circle : undefined;

    return (
        <div className={styles.container}>
            <div className={styles.divider} />
            <div className={styles.preview}>
                <div className={styles.content}>
                    {collageUrls ? (
                        <div className={styles.imageContainer}>
                            <EchoPlaylistCollage urls={collageUrls} />
                        </div>
                    ) : showImage || hashUrl ? (
                        <div
                            className={`${styles.imageContainer}${shapeClass ? ` ${shapeClass}` : ''}`}
                            style={
                                hashUrl
                                    ? {
                                          backgroundImage: `url(${hashUrl})`,
                                          backgroundPosition: 'center',
                                          backgroundSize: 'cover',
                                      }
                                    : undefined
                            }
                        >
                            {showImage && resolvedSrc ? (
                                <img
                                    alt=""
                                    className={styles.image}
                                    onError={() => setFailedSrc(resolvedSrc)}
                                    src={resolvedSrc}
                                />
                            ) : null}
                            <div className={styles.imageOverlay} />
                        </div>
                    ) : (
                        <div
                            className={`${styles.iconContainer}${shapeClass ? ` ${shapeClass}` : ''}`}
                        >
                            {itemType === LibraryItem.ALBUM && <Icon icon="album" size="md" />}
                            {itemType === LibraryItem.SONG && <Icon icon="itemSong" size="md" />}
                            {itemType === LibraryItem.ALBUM_ARTIST && (
                                <Icon icon="emptyArtistImage" size="md" />
                            )}
                            {itemType === LibraryItem.ARTIST && (
                                <Icon icon="emptyArtistImage" size="md" />
                            )}
                            {itemType === LibraryItem.PLAYLIST && (
                                <Icon icon="playlist" size="md" />
                            )}
                            {itemType === LibraryItem.GENRE && <Icon icon="genre" size="md" />}
                            {itemType === LibraryItem.FOLDER && <Icon icon="folder" size="md" />}
                            {!itemType && <Icon icon="library" size="md" />}
                        </div>
                    )}
                    <div className={styles.textContainer}>
                        <Text className={styles.name} isNoSelect>
                            {itemName}
                        </Text>
                        {isMultiple && (
                            <Text className={styles.count} isNoSelect>
                                +{t('common.itemsMore', { count: itemCount - 1 })}
                            </Text>
                        )}
                    </div>
                </div>
            </div>
        </div>
    );
};

ContextMenuPreview.displayName = 'ContextMenuPreview';
