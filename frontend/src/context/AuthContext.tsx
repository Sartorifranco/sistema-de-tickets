import React, { createContext, useState, useContext, useEffect, useCallback, ReactNode } from 'react';
import api from '../config/axiosConfig';
import { User, ApiResponseError } from '../types';
import { isAxiosErrorTypeGuard } from '../utils/typeGuards';
import { normalizeAuthUser } from '../utils/permissions';

interface LoginData {
    email: string;
    password: string;
}

interface RegisterData {
    username: string;
    email: string;
    password: string;
    role: 'client' | 'agent' | 'admin';
    department_id?: number | null;
}

export type LoginResult = true | { mfaRequired: true; mfaToken: string };

export type MfaVerifyResult = { recoveryCodesLeft?: number };

export class AuthApiError extends Error {
    code?: string;
    constructor(message: string, code?: string) {
        super(message);
        this.name = 'AuthApiError';
        this.code = code;
    }
}

interface AuthContextType {
    user: User | null;
    token: string | null;
    isAuthenticated: boolean;
    loading: boolean;
    error: string | null;
    login: (credentials: LoginData, options?: { mfaCapable?: boolean }) => Promise<LoginResult>;
    verifyMfa: (mfaToken: string, code: string) => Promise<MfaVerifyResult>;
    applySession: (token: string, refreshToken: string | null | undefined, user: User) => void;
    register: (userData: any) => Promise<boolean>;
    logout: () => void;
    refreshSession: () => Promise<boolean>;
    clearError: () => void;
    updateUserContext: (updatedUserData: Partial<User>) => void;
}

export const AuthContext = createContext<AuthContextType | undefined>(undefined);

function extractApiError(err: unknown, fallback: string): AuthApiError {
    if (isAxiosErrorTypeGuard(err)) {
        const data = err.response?.data as ApiResponseError | undefined;
        return new AuthApiError(data?.message || fallback, data?.code);
    }
    if (err instanceof Error) return new AuthApiError(err.message);
    return new AuthApiError(fallback);
}

export const AuthProvider: React.FC<{ children: ReactNode }> = ({ children }) => {
    const [user, setUser] = useState<User | null>(null);
    const [token, setToken] = useState<string | null>(null);
    const [isAuthenticated, setIsAuthenticated] = useState<boolean>(false);
    const [loading, setLoading] = useState<boolean>(true); // Inicia en true para la verificación inicial
    const [error, setError] = useState<string | null>(null);

    const logout = useCallback(() => {
        localStorage.removeItem('token');
        localStorage.removeItem('refreshToken');
        delete api.defaults.headers.common['Authorization'];
        setToken(null);
        setUser(null);
        setIsAuthenticated(false);
        setError(null);
    }, []);

    const applySession = useCallback((newToken: string, newRefreshToken: string | null | undefined, userData: User) => {
        localStorage.setItem('token', newToken);
        if (newRefreshToken) localStorage.setItem('refreshToken', newRefreshToken);
        api.defaults.headers.common['Authorization'] = `Bearer ${newToken}`;
        setToken(newToken);
        setUser(normalizeAuthUser(userData));
        setIsAuthenticated(true);
        setError(null);
    }, []);
    
    // ✅ CORRECCIÓN: El 'useEffect' de verificación de sesión es más simple y robusto.
    useEffect(() => {
        const verifyUserSession = async () => {
            const storedToken = localStorage.getItem('token');
            if (storedToken) {
                try {
                    api.defaults.headers.common['Authorization'] = `Bearer ${storedToken}`;
                    const response = await api.get('/api/auth/me');
                    const userData = normalizeAuthUser(response.data.user);
                    setUser(userData);
                    setIsAuthenticated(true);
                    setToken(localStorage.getItem('token'));
                } catch (err) {
                    // Si el token es inválido o expiró, llama a logout para limpiar todo
                    logout(); 
                }
            }
            setLoading(false); // La carga inicial termina aquí, haya o no token
        };
        verifyUserSession();
    }, [logout]); // logout está en las dependencias

    const login = useCallback(async (credentials: LoginData, options?: { mfaCapable?: boolean }): Promise<LoginResult> => {
        // No tocar `loading` global: desmontaría LoginPage y perdería el mfaToken en estado.
        setError(null);
        try {
            const body = options?.mfaCapable === true
                ? { ...credentials, mfaCapable: true }
                : credentials;
            const response = await api.post('/api/auth/login', body);

            if (response.data?.mfaRequired === true && response.data?.mfaToken) {
                return { mfaRequired: true, mfaToken: String(response.data.mfaToken) };
            }
            
            if (response.data && response.data.token && response.data.user) {
                const { token: newToken, refreshToken: newRefreshToken, user: userData } = response.data;
                applySession(newToken, newRefreshToken, userData);
                return true;
            }

            throw new Error('La respuesta del servidor no tiene el formato esperado.');
        } catch (err: unknown) {
            const apiErr = extractApiError(err, 'Error de inicio de sesión.');
            setError(apiErr.message);
            logout();
            throw apiErr;
        }
    }, [logout, applySession]);

    const verifyMfa = useCallback(async (mfaToken: string, code: string): Promise<MfaVerifyResult> => {
        setError(null);
        try {
            const response = await api.post('/api/auth/mfa/verify', { mfaToken, code });
            if (!response.data?.token || !response.data?.user) {
                throw new AuthApiError('La respuesta del servidor no tiene el formato esperado.');
            }
            const { token: newToken, refreshToken: newRefreshToken, user: userData, recoveryCodesLeft } = response.data;
            applySession(newToken, newRefreshToken, userData);
            const result: MfaVerifyResult = {};
            if (typeof recoveryCodesLeft === 'number') {
                result.recoveryCodesLeft = recoveryCodesLeft;
            }
            return result;
        } catch (err: unknown) {
            throw extractApiError(err, 'Error al verificar el código.');
        }
    }, [applySession]);


    const refreshSession = useCallback(async (): Promise<boolean> => {
        const storedRefreshToken = localStorage.getItem('refreshToken');
        if (!storedRefreshToken) return false;
        try {
            const response = await api.post('/api/auth/refresh', { refreshToken: storedRefreshToken });
            const { token: newToken, user: userData } = response.data;
            localStorage.setItem('token', newToken);
            api.defaults.headers.common['Authorization'] = `Bearer ${newToken}`;
            setToken(newToken);
            setUser(normalizeAuthUser(userData));
            setIsAuthenticated(true);
            return true;
        } catch {
            logout();
            return false;
        }
    }, [logout]);

    const register = useCallback(async (_userData: RegisterData) => { return false; }, []);
    const clearError = useCallback(() => setError(null), []);
    const updateUserContext = useCallback((updatedUserData: Partial<User>) => {
        setUser(prevUser => prevUser ? { ...prevUser, ...updatedUserData } : null);
    }, []);

    const value = {
        user,
        token,
        isAuthenticated,
        loading,
        error,
        login,
        verifyMfa,
        applySession,
        register,
        logout,
        refreshSession,
        clearError,
        updateUserContext,
    };
    
    // Muestra una pantalla de carga solo durante la verificación inicial
    if (loading) {
        const fieldApp = typeof window !== 'undefined' && /^\/(mobile|depositarios)\/?$/.test(window.location.pathname);
        if (fieldApp) {
            return (
                <div className="min-h-screen bg-slate-900 text-white flex flex-col items-center justify-center gap-3">
                    <p className="text-3xl font-bold">Recorridos</p>
                    <p className="text-sm text-slate-300">Abriendo la hoja de ruta…</p>
                </div>
            );
        }
        return (
            <div className="flex items-center justify-center min-h-screen">
                <div className="animate-spin rounded-full h-32 w-32 border-b-2 border-red-600"></div>
            </div>
        );
    }

    return (
        <AuthContext.Provider value={value}>
            {children}
        </AuthContext.Provider>
    );
};

export const useAuth = () => {
    const context = useContext(AuthContext);
    if (context === undefined) {
        throw new Error('useAuth must be used within an AuthProvider');
    }
    return context;
};
