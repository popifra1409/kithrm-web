import { useRef, useState } from 'react';
import {
    CAPTURE_QUALITIES,
    MAX_UPLOAD_BYTES,
    PHOTO_EXTENSIONS,
    carriedBesides,
    captureRoom,
    fileSizeLabel,
    lightestFittingCapture,
    loadRefusal,
    photoRefusal,
    photoWarning,
    uploadRefusal,
    uploadsBlocked,
} from '../lib/uploads';
import type { PhotoPixels } from '../lib/uploads';
import { useLang } from '../context/LangContext';

interface Props {
    label: string;
    file: File | null;
    onChange: (file: File | null) => void;
    required?: boolean;
    /** Formats et taille acceptés, tels que promis par l'écran. Omis = rien n'affiché. */
    hint?: string;
    /** Les pièces du même envoi, photo comprise : leur cumul se refuse à la sélection. */
    attached?: File[];
}

export default function PhotoCaptureInput({ label, file, onChange, required, hint, attached = [] }: Props) {
    const { tr } = useLang();
    const fileInputRef = useRef<HTMLInputElement>(null);
    const videoRef = useRef<HTMLVideoElement>(null);
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const streamRef = useRef<MediaStream | null>(null);

    const [isCameraOpen, setIsCameraOpen] = useState(false);
    const [cameraError, setCameraError] = useState<string | null>(null);
    // Ce qui se dit sans bloquer : une photo qui s'ouvre mais se lit mal, une photo réduite pour
    // tenir. Une alerte aurait coupé la saisie pour une pièce qui part quand même.
    const [note, setNote] = useState<string | null>(null);

    const previewUrl = file ? URL.createObjectURL(file) : null;

    async function openCamera() {
        setCameraError(null);
        try {
            const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user' } });
            streamRef.current = stream;
            setIsCameraOpen(true);
            // Le <video> n'est monté qu'après le rendu ; on attend le prochain tick.
            setTimeout(() => {
                if (videoRef.current) {
                    videoRef.current.srcObject = stream;
                }
            }, 0);
        } catch {
            setCameraError(tr.photo.cameraDenied);
        }
    }

    function closeCamera() {
        streamRef.current?.getTracks().forEach((track) => track.stop());
        streamRef.current = null;
        setIsCameraOpen(false);
    }

    async function capturePhoto() {
        const video = videoRef.current;
        const canvas = canvasRef.current;
        if (!video || !canvas) return;

        // Le <video> est monté avant que la caméra ne fournisse une image : capturer à cet instant
        // peignait un rectangle noir, et ce rectangle partait comme une photo valide.
        if (video.videoWidth < 1 || video.videoHeight < 1) {
            setCameraError(tr.photo.cameraNotReady);
            return;
        }

        const blocked = uploadsBlocked(tr.uploads);

        if (blocked) {
            setCameraError(blocked);
            return;
        }

        canvas.width = video.videoWidth;
        canvas.height = video.videoHeight;
        canvas.getContext('2d')?.drawImage(video, 0, 0, canvas.width, canvas.height);

        // Une photo prise ici ne se refuse pas : elle se réduit jusqu'à tenir dans la place qu'il
        // reste. La refuser renverrait l'employé chercher un logiciel de retouche.
        const room = captureRoom(carriedBesides(attached, file));
        const fitted = await lightestFittingCapture((quality) => encodeCanvas(canvas, quality), room);

        if (!fitted) {
            // La caméra reste ouverte : la reprise se fait dans la seconde qui suit, pas après
            // avoir refermé l'écran et recommencé depuis le début.
            setCameraError(tr.photo.captureTooHeavy(fileSizeLabel(room, tr.uploads.units)));
            return;
        }

        const captured = new File([fitted.blob], `photo-${Date.now()}.jpg`, { type: 'image/jpeg' });

        // La compression arrange le poids, jamais le nombre de pièces que PHP lit.
        const tooMany = loadRefusal(captured, carriedBesides(attached, file), tr.uploads);

        if (tooMany) {
            setCameraError(tooMany);
            return;
        }

        setNote(
            photoWarning({ width: canvas.width, height: canvas.height }, tr.uploads) ??
                (fitted.quality < CAPTURE_QUALITIES[0]
                    ? tr.photo.compressedPhoto(fileSizeLabel(captured.size, tr.uploads.units))
                    : null),
        );
        setCameraError(null);
        onChange(captured);
        closeCamera();
    }

    /**
     * Le fichier que l'employé vient de choisir, accepté ou refusé avant qu'il ne remplisse la
     * suite. Refuser à la sélection plutôt qu'à l'envoi : les cinq étapes suivante n'auraient
     * rien apporté.
     */
    async function acceptPicked(picked: File) {
        setNote(null);

        if (picked.size === 0) {
            alert(tr.census.file.emptyFile(picked.name));
            return;
        }

        const refusal =
            uploadRefusal(picked, PHOTO_EXTENSIONS, MAX_UPLOAD_BYTES, tr.uploads) ??
            loadRefusal(picked, carriedBesides(attached, file), tr.uploads);

        if (refusal) {
            alert(refusal);
            return;
        }

        const pixels = await readPhotoPixels(picked);
        const broken = photoRefusal(pixels, picked.name, tr.uploads);

        if (broken) {
            alert(broken);
            return;
        }

        onChange(picked);

        const warning = photoWarning(pixels, tr.uploads);

        if (warning) {
            setNote(warning);
        }
    }

    return (
        <div>
            <label className="block text-xs font-semibold text-gray-500 mb-1">
                {label} {required && '*'}
            </label>

            {hint && <p className="text-xs text-gray-400 -mt-0.5 mb-2">{hint}</p>}

            {isCameraOpen ? (
                <div className="rounded-lg overflow-hidden border border-gray-300">
                    <video ref={videoRef} autoPlay playsInline className="w-full bg-black" />
                    <canvas ref={canvasRef} className="hidden" />
                    <div className="flex gap-2 p-2 bg-gray-50">
                        <button
                            type="button"
                            onClick={() => void capturePhoto()}
                            className="flex-1 bg-primary text-white rounded-lg py-2 text-xs font-semibold"
                        >
                            {tr.photo.capture}
                        </button>
                        <button
                            type="button"
                            onClick={closeCamera}
                            className="flex-1 border border-gray-300 rounded-lg py-2 text-xs font-medium text-gray-700"
                        >
                            {tr.photo.cancel}
                        </button>
                    </div>
                </div>
            ) : (
                <div className="flex items-center gap-3">
                    {previewUrl ? (
                        <img src={previewUrl} alt="" className="w-14 h-14 rounded-full object-cover border border-gray-300" />
                    ) : (
                        <div className="w-14 h-14 rounded-full bg-gray-100 border border-gray-300 flex items-center justify-center text-gray-400 text-xl">
                            👤
                        </div>
                    )}

                    <div className="flex gap-2 flex-wrap">
                        <button
                            type="button"
                            onClick={() => fileInputRef.current?.click()}
                            className="border border-gray-300 rounded-lg px-3 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-50"
                        >
                            {tr.photo.chooseFile}
                        </button>
                        <button
                            type="button"
                            onClick={openCamera}
                            className="border border-gray-300 rounded-lg px-3 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-50"
                        >
                            {tr.photo.useCamera}
                        </button>
                        {file && (
                            <button
                                type="button"
                                onClick={() => {
                                    setNote(null);
                                    onChange(null);
                                }}
                                className="text-xs font-medium text-red-600 hover:underline px-1"
                            >
                                {tr.photo.remove}
                            </button>
                        )}
                    </div>

                    <input
                        ref={fileInputRef}
                        type="file"
                        accept="image/*"
                        onChange={(e) => {
                            const picked = e.target.files?.[0] ?? null;

                            // Le champ se libère tout de suite : sans cela, reprendre le même
                            // fichier après l'avoir retiré ne déclenche aucun événement, et la
                            // photo ne revient jamais.
                            e.target.value = '';

                            if (picked) void acceptPicked(picked);
                        }}
                        className="hidden"
                    />
                </div>
            )}

            {cameraError && <p className="text-xs text-red-600 mt-1">{cameraError}</p>}
            {note && <p className="text-xs text-amber-700 mt-1">{note}</p>}
        </div>
    );
}

/** Le `<canvas>` déjà peint, encodé en JPEG à une qualité donnée ; null si le navigateur refuse. */
function encodeCanvas(canvas: HTMLCanvasElement, quality: number): Promise<Blob | null> {
    return new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));
}

/**
 * Les dimensions réelles de l'image, lues dans ses octets, ou null si elle ne s'ouvre pas.
 *
 * L'extension ne disait rien : un PDF renommé `.jpg` franchissait le contrôle de format et de
 * poids, et le serveur répondait « la photo doit être une image » à quelqu'un qui venait d'en
 * fournir une. `createImageBitmap` manque sur de vieilles WebView, d'où le repli sur `<img>`,
 * qui lit exactement les mêmes formats que le serveur accepte (JPG, PNG).
 */
async function readPhotoPixels(file: File): Promise<PhotoPixels | null> {
    if (typeof createImageBitmap === 'function') {
        try {
            const bitmap = await createImageBitmap(file);
            const pixels = { width: bitmap.width, height: bitmap.height };
            bitmap.close();

            return pixels;
        } catch {
            return null;
        }
    }

    const url = URL.createObjectURL(file);

    try {
        return await new Promise<PhotoPixels | null>((resolve) => {
            const img = new Image();
            img.onload = () => resolve({ width: img.naturalWidth, height: img.naturalHeight });
            img.onerror = () => resolve(null);
            img.src = url;
        });
    } finally {
        URL.revokeObjectURL(url);
    }
}
