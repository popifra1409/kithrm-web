/**
 * Contrat des pièces jointes du recensement : l'écran promet la limite que la machine
 * *accepte de lire*, pas celle que le validateur Laravel écrit dans sa règle.
 *
 * La nuance a son importance. `photo` et les deux pièces du contrat portent `max:4096`,
 * soit 4 Mio, et `documentRefusal()` applique la même valeur aux pièces des ayants droit
 * et des diplômes — mais `upload_max_filesize = 2M` dans le `php.ini` qui sert l'API. Une
 * pièce de 3 Mio ne rencontre donc jamais ce message de taille : PHP la retire du corps
 * avant le validateur, et le serveur répond alors que « tout fichier au-delà de
 * max_file_uploads » a été refusé — une cause que l'employé ne peut pas vérifier lui-même.
 * Être plus sévère qu'une règle de validation est ici le seul moyen de ne pas l'être plus
 * que la machine.
 *
 * Les chiffres ci-dessous sont ceux livrés avec l'écran ; `applyUploadCeilings()` les remplace par
 * ceux que `/app-info` publie, dès que le serveur les signe. Un écran resté hors ligne, ou branché
 * sur une API d'avant ce champ, garde donc les siens — et une API qui ne signe que son `php.ini` ne
 * peut que les baisser.
 */
import type { UploadCeilings } from '../api/appInfo';
import type { Dict } from '../i18n/fr';

/** Ce que la machine livrée avec l'écran accepte : une pièce à la mesure d'`upload_max_filesize`. */
const SHIPPED_PER_FILE_BYTES = 2 * 1024 * 1024;

/**
 * Toutes les pièces d'un même envoi tiennent sous `post_max_size` (8M sur le poste où l'écran a
 * été écrit). C'est le corps complet de la requête que PHP lit ou refuse de lire : l'enveloppe
 * multipart — noms de champs, en-têtes, tout le texte déjà saisi — occupe le reste, d'où 7 Mio
 * plutôt que 8. Le recensement voyageant en une seule requête, ce chiffre est celui qui refuse
 * cinq scans de 1,5 Mio parfaitement conformes pris isolément. Ce n'est qu'un repli : `applyUploadCeilings`
 * le remplace par celui du serveur dès que celui-ci le signe.
 */
const SHIPPED_TOTAL_BYTES = 7 * 1024 * 1024;

/** `max_file_uploads` : au-delà, PHP ne dit rien, il ne reçoit pas la pièce de trop. */
const SHIPPED_MAX_FILES = 20;

/**
 * Plafonds en vigueur, tels que les lit l'écran.
 *
 * Un serveur qui ne signe pas ses chiffres est borné au plus sévère des deux : `client_max_body_size`
 * de nginx ou `LimitRequestBody` d'Apache coupent la requête *avant* PHP, qui n'en sait rien, et un
 * `upload_max_filesize` de 2 Go publié par un `php.ini` mal lu ne vaut donc pas une promesse de 2 Go.
 * Un serveur signé (`guaranteed`) a déjà fait ce tri lui-même — il publie le plus sévère de son
 * `php.ini` et du plafond que l'exploitant a posé pour *ce* serveur-là — et sa valeur devient la
 * promesse, seule façon de laisser partir un recensement de cinq scans.
 */
export let MAX_UPLOAD_BYTES = SHIPPED_PER_FILE_BYTES;
export let MAX_TOTAL_UPLOAD_BYTES = SHIPPED_TOTAL_BYTES;
export let MAX_UPLOAD_FILES = SHIPPED_MAX_FILES;

/**
 * Les chiffres du serveur, appliqués aux promesses de l'écran. `null` (PHP illimité, API muette,
 * ancienne version) laisse la valeur livrée reprendre la main ; zéro est une valeur comme une
 * autre — c'est le `file_uploads = Off` que traduit `uploadsBlocked()`.
 */
export function applyUploadCeilings(uploads?: UploadCeilings | null): void {
    if (!uploads) return;

    const borner = uploads.guaranteed ? retenue : auPlusSevere;

    MAX_UPLOAD_BYTES = borner(uploads.per_file_bytes, SHIPPED_PER_FILE_BYTES);
    MAX_TOTAL_UPLOAD_BYTES = borner(uploads.total_bytes, SHIPPED_TOTAL_BYTES);
    MAX_UPLOAD_FILES = borner(uploads.max_files, SHIPPED_MAX_FILES);
}

/** Un serveur signé : son chiffre tient, seul son silence reprend la valeur livrée. */
function retenue(value: number | null | undefined, shipped: number): number {
    return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : shipped;
}

/** Un serveur non signé : il peut abaisser la promesse, jamais l'augmenter. */
function auPlusSevere(value: number | null | undefined, shipped: number): number {
    return Math.min(retenue(value, shipped), shipped);
}

export const DOCUMENT_EXTENSIONS = ['pdf', 'jpg', 'jpeg', 'png'];

/** Une photo ne se livre pas en PDF. */
export const PHOTO_EXTENSIONS = ['jpg', 'jpeg', 'png'];

/** Les libellés viennent du dictionnaire : ces fonctions n'en choisissent aucun. */
type UploadCopy = Dict['uploads'];

export function fileSizeLabel(bytes: number, units: UploadCopy['units']): string {
  if (bytes < 1024) return `${bytes} ${units.b}`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} ${units.kb}`;
  // En Mio, arrondi au centième et toujours vers le haut : une pièce qui dépasse la limite
  // ne doit jamais s'afficher avec le même chiffre qu'elle, sinon le refus se lit « pèse
  // 2 Mo alors que la limite est 2 Mo » et l'employé n'a plus rien à comprendre.
  const mib = Math.ceil((bytes / (1024 * 1024)) * 100) / 100;
  return `${mib.toFixed(2).replace(/\.0+$/, '').replace(/(\.\d)0$/, '$1')} ${units.mb}`;
}

/** Le poids cumulé des pièces d'un envoi — ce que `post_max_size` regarde. */
export function totalBytes(files: File[]): number {
  return files.reduce((sum, f) => sum + f.size, 0);
}

/** Les deux pièces les plus lourdes, nommées : ce sont elles que l'employé doit reprendre. */
export function heaviestLabel(files: File[], units: UploadCopy['units']): string {
  return [...files]
    .sort((a, b) => b.size - a.size)
    .slice(0, 2)
    .map((f) => `${f.name} (${fileSizeLabel(f.size, units)})`)
    .join(', ');
}

/** « pdf, jpg, jpeg, png » se lit « PDF, JPG ou PNG » : JPEG n'est pas un format à part. */
export function formatsLabel(extensions: string[], t: UploadCopy): string {
  const unique = [...new Set(extensions.map((ext) => (ext === 'jpeg' ? 'jpg' : ext)))].map((ext) => ext.toUpperCase());
  const last = unique.pop();
  return unique.length ? `${unique.join(', ')} ${t.or} ${last}` : `${last}`;
}

export function uploadHint(extensions: string[], maxBytes: number, t: UploadCopy): string {
  if (maxBytes <= 0) return t.blockedHint;

  return t.hint(formatsLabel(extensions, t), fileSizeLabel(maxBytes, t.units));
}

/**
 * Le serveur a publié un plafond à zéro : il ne lit aucune pièce, quoi que pèse la sienne. La
 * phrase se dit à la sélection comme à l'envoi, parce que le remplissage du formulaire n'a plus
 * aucun but et qu'un « limite : 0 o » laisserait l'employé chercher dans son dossier.
 */
export function uploadsBlocked(t: UploadCopy): string | null {
  return MAX_UPLOAD_BYTES <= 0 || MAX_TOTAL_UPLOAD_BYTES <= 0 || MAX_UPLOAD_FILES <= 0 ? t.blocked() : null;
}

function extensionOf(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : '';
}

/**
 * Ce qu'il faut dire du fichier que l'employé vient de choisir, ou null s'il passera.
 * Refuser à la sélection évite de laisser remplir les cinq étapes pour rien : le
 * serveur refuserait de toute façon, et l'employé n'aurait rien gagné.
 */
export function uploadRefusal(file: File, extensions: string[], maxBytes: number, t: UploadCopy): string | null {
  const blocked = uploadsBlocked(t);

  if (blocked) {
    return blocked;
  }

  const formats = formatsLabel(extensions, t);
  const ext = extensionOf(file.name);

  if (!extensions.includes(ext)) {
    return t.refusedFormat(file.name, ext ? t.isFile(ext.toUpperCase()) : t.noExtension, formats);
  }

  if (file.size > maxBytes) {
    return t.refusedSize(file.name, fileSizeLabel(file.size, t.units), fileSizeLabel(maxBytes, t.units));
  }

  return null;
}

/**
 * Les pièces qui voyageraient *à côté* de celle que ce champ reçoit : les fichiers qu'il
 * remplace sont retirés du cumul, puisqu'ils ne partiront pas.
 */
export function carriedBesides(carried: File[], ...replaced: Array<File | null | undefined>): File[] {
  const gone = new Set(replaced.filter((f): f is File => !!f));
  return carried.filter((f) => !gone.has(f));
}

/**
 * Ce que l'envoi ne transporterait pas *avec* cette pièce-là : le poids cumulé du corps, ou le
 * nombre de pièces que PHP lit.
 *
 * Le contrôle au choix de chaque fichier ne portait que sur sa propre taille, si bien que
 * trois scans parfaitement conformes de 2,5 Mio se cumulaient en silence pour mourir au
 * récapitulatif — voire en route, sans réponse. `carried` s'appelle donc avec `carriedBesides()` :
 * les pièces qui partiront vraiment, ni celle-ci ni celle qu'elle remplace.
 */
export function loadRefusal(incoming: File, carried: File[], t: UploadCopy): string | null {
  const blocked = uploadsBlocked(t);

  if (blocked) {
    return blocked;
  }

  const projected = totalBytes(carried) + incoming.size;

  if (projected > MAX_TOTAL_UPLOAD_BYTES) {
    return t.refusedTotal(
      incoming.name,
      fileSizeLabel(projected, t.units),
      fileSizeLabel(MAX_TOTAL_UPLOAD_BYTES, t.units),
      heaviestLabel([...carried, incoming], t.units),
    );
  }

  if (carried.length + 1 > MAX_UPLOAD_FILES) {
    return t.refusedCount(String(carried.length + 1), String(MAX_UPLOAD_FILES));
  }

  return null;
}

/**
 * En dessous de ce nombre de pixels sur le plus petit côté, un visage ne se reconnaît plus à
 * l'écran. Le dire n'arrête pas l'envoi : une pièce illisible bloque le recensement, une pièce
 * petite ne fait que fragiliser la vérification — l'employé peut donc passer outre en connaissance
 * de cause, et la reprendre s'il le souhaite.
 */
export const MIN_PHOTO_EDGE_PX = 120;

export type PhotoPixels = { width: number; height: number };

/**
 * Ce que dit une photo qui ne s'ouvre pas. `null` = les octets du fichier ont été lus et n'ont
 * produit aucune image.
 *
 * Le contrôle porte sur les octets et non sur l'extension, parce que l'extension ne prouve rien :
 * un PDF ou une capture d'écran renommés `.jpg` passent `uploadRefusal()` et meurent au serveur,
 * qui répond « la photo doit être une image » à quelqu'un qui vient d'en fournir une.
 */
export function photoRefusal(px: PhotoPixels | null, name: string, t: UploadCopy): string | null {
  if (px === null || px.width < 1 || px.height < 1) {
    return t.refusedBroken(name);
  }

  return null;
}

/** L'avertissement de taille, ou null si la photo se voit. */
export function photoWarning(px: PhotoPixels | null, t: UploadCopy): string | null {
  if (px === null) return null;

  const edge = Math.min(px.width, px.height);

  return edge < MIN_PHOTO_EDGE_PX ? t.smallPhoto(String(px.width), String(px.height)) : null;
}

/**
 * Les qualités tentées, de la plus fidèle à la plus légère, pour une photo sortie de la caméra.
 * `canvas.toBlob()` ne refuse jamais une qualité — il produit simplement un fichier plus petit —
 * donc la première qui tient est aussi la meilleure qu'on puisse obtenir.
 */
export const CAPTURE_QUALITIES = [0.9, 0.8, 0.7, 0.6, 0.5];

/**
 * La photo prise par la caméra, réencodée jusqu'à tenir dans la place qu'il reste. null quand
 * même la qualité la plus basse dépasse : là, ce n'est plus à l'écran d'arranger l'image.
 *
 * Le cadrage est laissé à l'appelant (un `<canvas>`), cette fonction ne manipule aucun élément —
 * c'est ce qui la rend vérifiable hors navigateur.
 */
export async function lightestFittingCapture(
  encode: (quality: number) => Promise<Blob | null>,
  maxBytes: number,
): Promise<{ blob: Blob; quality: number } | null> {
  for (const quality of CAPTURE_QUALITIES) {
    const blob = await encode(quality);

    // Un blob vide n'est pas une photo qui tient juste mal : le codage a échoué. Continuer
    // coûte quatre tentatives de plus et donne une image plutôt qu'un refus.
    if (blob && blob.size > 0 && blob.size <= maxBytes) {
      return { blob, quality };
    }
  }

  return null;
}

/**
 * La place que le serveur laisse à la pièce qui sort de la caméra : le plafond d'une seule pièce,
 * moins le poids des pièces qui partiront avec elle. Viser seulement `MAX_UPLOAD_BYTES` produirait
 * une photo parfaitement conforme dont l'envoi entier, lui, ne passerait pas — et le refus
 * tomberait juste après, sur une photo que l'employé croyait bonne.
 */
export function captureRoom(carried: File[]): number {
  return Math.max(0, Math.min(MAX_UPLOAD_BYTES, MAX_TOTAL_UPLOAD_BYTES - totalBytes(carried)));
}
