import { apiClient } from './client';

/**
 * Plafonds d'envoi lus dans le `php.ini` qui sert l'API. `total_bytes` est `null` quand PHP se
 * déclare illimité (`post_max_size = 0`) : seul le serveur web borne alors, et son chiffre ne se
 * lit nulle part — l'écran garde sa propre marge plutôt que de promettre l'inconnu.
 */
export interface UploadCeilings {
    per_file_bytes: number | null;
    total_bytes: number | null;
    max_files?: number | null;
}

export interface AppInfo {
    hospital_name: string;
    hospital_short_name: string;
    logo_url: string | null;
    favicon_url?: string | null;
    uploads?: UploadCeilings;
}

export async function fetchAppInfo(): Promise<AppInfo> {
    const { data } = await apiClient.get<AppInfo>('/app-info');
    return data;
}