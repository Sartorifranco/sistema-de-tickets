import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import api from '../config/axiosConfig';
import { toast } from 'react-toastify';

const GENERIC_MESSAGE =
    'Si el correo está registrado, te enviamos un enlace para restablecer la contraseña.';

const ForgotPasswordPage: React.FC = () => {
    const [email, setEmail] = useState('');
    const [loading, setLoading] = useState(false);
    const [sent, setSent] = useState(false);

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        const trimmed = email.trim();
        if (!trimmed) {
            toast.error('Ingresá tu correo electrónico.');
            return;
        }
        setLoading(true);
        try {
            await api.post('/api/auth/forgot-password', { email: trimmed });
            setSent(true);
        } catch {
            // Misma UX genérica ante error de red/servidor para no filtrar existencia.
            setSent(true);
        } finally {
            setLoading(false);
        }
    };

    return (
        <div className="min-h-screen flex items-center justify-center bg-gray-900 py-12 px-4">
            <div className="max-w-md w-full bg-white p-8 rounded-2xl shadow-2xl">
                <img
                    className="mx-auto h-20 w-auto"
                    src="/images/logo-grupo-bacar-horizontal.png"
                    alt="Grupo BACAR"
                />
                <h1 className="mt-6 text-center text-2xl font-bold text-gray-900">
                    ¿Olvidaste tu contraseña?
                </h1>

                {sent ? (
                    <div className="mt-8 space-y-6 text-center">
                        <p className="text-gray-700">{GENERIC_MESSAGE}</p>
                        <Link
                            to="/login"
                            className="inline-block w-full py-3 px-4 bg-red-600 hover:bg-red-700 text-white font-bold rounded-lg text-center"
                        >
                            Volver a iniciar sesión
                        </Link>
                    </div>
                ) : (
                    <>
                        <p className="mt-2 text-center text-sm text-gray-600">
                            Te enviamos un enlace a tu correo para elegir una contraseña nueva.
                        </p>
                        <form onSubmit={handleSubmit} className="mt-8 space-y-4">
                            <div>
                                <label htmlFor="email" className="block text-sm font-medium text-gray-700">
                                    Correo electrónico
                                </label>
                                <input
                                    id="email"
                                    name="email"
                                    type="email"
                                    autoComplete="email"
                                    required
                                    value={email}
                                    onChange={(e) => setEmail(e.target.value)}
                                    disabled={loading}
                                    className="mt-1 block w-full rounded-md border-gray-300 shadow-sm focus:ring-red-500 focus:border-red-500"
                                    placeholder="nombre@empresa.com"
                                />
                            </div>
                            <button
                                type="submit"
                                disabled={loading}
                                className="w-full py-3 px-4 bg-red-600 hover:bg-red-700 text-white font-bold rounded-lg disabled:opacity-50"
                            >
                                {loading ? 'Enviando...' : 'Enviar enlace'}
                            </button>
                        </form>
                        <p className="mt-6 text-center text-sm text-gray-600">
                            <Link to="/login" className="text-red-600 hover:text-red-700 font-medium underline">
                                Volver a iniciar sesión
                            </Link>
                        </p>
                    </>
                )}
            </div>
        </div>
    );
};

export default ForgotPasswordPage;
