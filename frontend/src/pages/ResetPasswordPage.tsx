import React, { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import api from '../config/axiosConfig';
import { toast } from 'react-toastify';

type PageState = 'loading' | 'invalid' | 'form' | 'done';

const ResetPasswordPage: React.FC = () => {
    const [searchParams] = useSearchParams();
    const token = searchParams.get('token') || '';

    const [pageState, setPageState] = useState<PageState>('loading');
    const [password, setPassword] = useState('');
    const [confirmPassword, setConfirmPassword] = useState('');
    const [showPassword, setShowPassword] = useState(false);
    const [loading, setLoading] = useState(false);

    useEffect(() => {
        if (!token) {
            setPageState('invalid');
            return;
        }

        let cancelled = false;
        api.get('/api/auth/reset-password/validate', { params: { token } })
            .then((res) => {
                if (cancelled) return;
                setPageState(res.data?.valid === true ? 'form' : 'invalid');
            })
            .catch(() => {
                if (!cancelled) setPageState('invalid');
            });

        return () => {
            cancelled = true;
        };
    }, [token]);

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        if (password.length < 8) {
            toast.error('La contraseña debe tener al menos 8 caracteres.');
            return;
        }
        if (password !== confirmPassword) {
            toast.error('Las contraseñas no coinciden.');
            return;
        }

        setLoading(true);
        try {
            const res = await api.post('/api/auth/reset-password', { token, password });
            if (res.data?.success) {
                setPageState('done');
            } else {
                toast.error(res.data?.message || 'No se pudo guardar la contraseña.');
            }
        } catch (err: unknown) {
            const data = (err as { response?: { data?: { message?: string; code?: string } } })
                ?.response?.data;
            if (data?.code === 'RESET_TOKEN_INVALID') {
                setPageState('invalid');
            }
            toast.error(data?.message || 'Error al restablecer la contraseña.');
        } finally {
            setLoading(false);
        }
    };

    if (pageState === 'loading') {
        return (
            <div className="min-h-screen flex items-center justify-center bg-gray-900 py-12 px-4">
                <div className="max-w-md w-full bg-white p-8 rounded-2xl shadow-2xl text-center">
                    <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-red-600 mx-auto" />
                    <p className="mt-4 text-gray-600">Verificando enlace...</p>
                </div>
            </div>
        );
    }

    if (pageState === 'invalid') {
        return (
            <div className="min-h-screen flex items-center justify-center bg-gray-900 py-12 px-4">
                <div className="max-w-md w-full bg-white p-8 rounded-2xl shadow-2xl text-center">
                    <img
                        className="mx-auto h-20 w-auto mb-4"
                        src="/images/logo-grupo-bacar-horizontal.png"
                        alt="Grupo BACAR"
                    />
                    <h1 className="text-2xl font-bold text-gray-800 mb-4">Enlace inválido o vencido</h1>
                    <p className="text-gray-600 mb-6">
                        El enlace venció o ya se usó. Pedí uno nuevo para restablecer tu contraseña.
                    </p>
                    <Link
                        to="/forgot-password"
                        className="inline-block w-full py-3 px-4 bg-red-600 hover:bg-red-700 text-white font-bold rounded-lg"
                    >
                        Pedir otro enlace
                    </Link>
                    <p className="mt-4 text-sm text-gray-600">
                        <Link to="/login" className="text-red-600 hover:text-red-700 underline font-medium">
                            Volver a iniciar sesión
                        </Link>
                    </p>
                </div>
            </div>
        );
    }

    if (pageState === 'done') {
        return (
            <div className="min-h-screen flex items-center justify-center bg-gray-900 py-12 px-4">
                <div className="max-w-md w-full bg-white p-8 rounded-2xl shadow-2xl text-center">
                    <img
                        className="mx-auto h-20 w-auto mb-4"
                        src="/images/logo-grupo-bacar-horizontal.png"
                        alt="Grupo BACAR"
                    />
                    <h1 className="text-2xl font-bold text-green-700 mb-4">Listo</h1>
                    <p className="text-gray-700 mb-6">Ya podés iniciar sesión con tu contraseña nueva.</p>
                    <Link
                        to="/login"
                        className="inline-block w-full py-3 px-4 bg-red-600 hover:bg-red-700 text-white font-bold rounded-lg"
                    >
                        Ir a iniciar sesión
                    </Link>
                </div>
            </div>
        );
    }

    const inputType = showPassword ? 'text' : 'password';

    return (
        <div className="min-h-screen flex items-center justify-center bg-gray-900 py-12 px-4">
            <div className="max-w-md w-full bg-white p-8 rounded-2xl shadow-2xl">
                <img
                    className="mx-auto h-20 w-auto"
                    src="/images/logo-grupo-bacar-horizontal.png"
                    alt="Grupo BACAR"
                />
                <h1 className="mt-6 text-center text-2xl font-bold text-gray-900">
                    Elegí una contraseña nueva
                </h1>
                <p className="mt-2 text-center text-sm text-gray-600">Mínimo 8 caracteres.</p>

                <form onSubmit={handleSubmit} className="mt-8 space-y-4">
                    <div>
                        <label htmlFor="password" className="block text-sm font-medium text-gray-700">
                            Contraseña nueva *
                        </label>
                        <div className="mt-1 relative">
                            <input
                                id="password"
                                name="password"
                                type={inputType}
                                required
                                minLength={8}
                                autoComplete="new-password"
                                value={password}
                                onChange={(e) => setPassword(e.target.value)}
                                className="block w-full rounded-md border-gray-300 shadow-sm focus:ring-red-500 focus:border-red-500 pr-24"
                                placeholder="Mínimo 8 caracteres"
                            />
                            <button
                                type="button"
                                onClick={() => setShowPassword((v) => !v)}
                                className="absolute inset-y-0 right-0 px-3 text-sm text-red-600 hover:text-red-700 font-medium"
                            >
                                {showPassword ? 'Ocultar' : 'Mostrar'}
                            </button>
                        </div>
                    </div>
                    <div>
                        <label htmlFor="confirmPassword" className="block text-sm font-medium text-gray-700">
                            Repetir contraseña *
                        </label>
                        <input
                            id="confirmPassword"
                            name="confirmPassword"
                            type={inputType}
                            required
                            minLength={8}
                            autoComplete="new-password"
                            value={confirmPassword}
                            onChange={(e) => setConfirmPassword(e.target.value)}
                            className="mt-1 block w-full rounded-md border-gray-300 shadow-sm focus:ring-red-500 focus:border-red-500"
                            placeholder="Repetir contraseña"
                        />
                    </div>
                    <button
                        type="submit"
                        disabled={loading}
                        className="w-full py-3 px-4 bg-red-600 hover:bg-red-700 text-white font-bold rounded-lg disabled:opacity-50"
                    >
                        {loading ? 'Guardando...' : 'Guardar contraseña'}
                    </button>
                </form>
            </div>
        </div>
    );
};

export default ResetPasswordPage;
