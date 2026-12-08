export const appendMissingPlaylistIds = (
    currentOrder: string[],
    playlistIds: string[],
): string[] => {
    const seen = new Set(currentOrder);
    const missing = playlistIds.filter((id) => !seen.has(id));
    return missing.length > 0 ? [...currentOrder, ...missing] : currentOrder;
};

export const orderPlaylistsByIds = <T extends { id: string }>(
    playlists: T[],
    orderIds: string[],
): T[] => {
    const byId = new Map(playlists.map((item) => [item.id, item]));
    const inOrder = orderIds
        .map((id) => byId.get(id))
        .filter((item): item is T => item !== undefined);
    const orderSet = new Set(orderIds);
    const remaining = playlists.filter((item) => !orderSet.has(item.id));
    return [...inOrder, ...remaining];
};

export const movePlaylistByIndex = (
    orderedIds: string[],
    fromIndex: number,
    toIndex: number,
): string[] => {
    if (
        fromIndex === toIndex ||
        fromIndex < 0 ||
        toIndex < 0 ||
        fromIndex >= orderedIds.length ||
        toIndex >= orderedIds.length
    ) {
        return orderedIds;
    }

    const next = [...orderedIds];
    const [moved] = next.splice(fromIndex, 1);
    next.splice(toIndex, 0, moved);
    return next;
};

export const computeTargetDragIndex = (
    startIndex: number,
    deltaY: number,
    slotPitch: number,
    itemCount: number,
): number => {
    if (itemCount <= 1 || slotPitch <= 0) return startIndex;
    const raw = startIndex + Math.round(deltaY / slotPitch);
    return Math.max(0, Math.min(itemCount - 1, raw));
};

export const computeSiblingOffsetY = (
    itemIndex: number,
    startIndex: number,
    targetIndex: number,
    slotPitch: number,
): number => {
    if (itemIndex === startIndex || startIndex === targetIndex) return 0;
    if (targetIndex > startIndex && itemIndex > startIndex && itemIndex <= targetIndex) {
        return -slotPitch;
    }
    if (targetIndex < startIndex && itemIndex >= targetIndex && itemIndex < startIndex) {
        return slotPitch;
    }
    return 0;
};
