export type FileType = '-' | 'd' | 'c' | 'b' | 's' | 'p' | 'l' | '';

export declare interface FileItem {
    filename: string;
    type: FileType;
    mode: string;
    user?: string;
    group?: string;
    size: number,
    mtime: number,
    link?: LinkInfo;
    access?: PermInfo;
}

export declare interface LinkInfo {
    target?: string;
    broken?: boolean;
}

export declare interface PermInfo {
    read: boolean;
    write: boolean;
    execute: boolean;
}
