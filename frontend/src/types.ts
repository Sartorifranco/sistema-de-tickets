import { ReactNode } from "react";

// --- CORE INTERFACES ---
export interface Attachment {
    id: number;
    file_name: string;
    file_path: string;
    file_type: string | null; // ✅ MODIFICACIÓN: Cambiado de 'any' a 'string | null'
}

export interface Comment {
    user_username: ReactNode;
    id: number;
    ticket_id: number;
    user_id: number | null; // User ID puede ser null para comentarios del sistema
    username: string;
    comment_text: string;
    created_at: string;
    updated_at: string;
    is_internal: boolean;
}

// ====================================================================
// COMPANY TYPES
// ====================================================================
export interface Company {
    id: number;
    name: string;
}

// ====================================================================
// USER TYPES
// ====================================================================
export type UserRole = 'admin' | 'agent' | 'client' | 'boss' | 'purchasing' | 'supplier';

export interface User {
    last_name: any;
    first_name: any;
    id: number;
    username: string;
    email: string;
    role: UserRole;
    department_id: number | null;
    company_id: number | null;
    company_name?: string;
    department_name?: string | null;
    created_at?: string;
    updated_at?: string;
    /** RBAC: solo rol admin */
    is_super_admin?: boolean;
    permissions?: string[];
    /** Datos extra del listado de administración */
    is_active?: boolean;
    tickets_created?: number;
    assigned_active?: number;
    last_activity_at?: string | null;
}

// ====================================================================
// DEPARTMENT & PROBLEM TYPES
// ====================================================================
export interface Department {
    id: number;
    name: string;
    description: string;
    company_id?: number | null;
    company_name?: string;
    created_at: string;
    updated_at: string;
}

export interface TicketCategory {
    id: number;
    name: string;
}

export interface PredefinedProblem {
    id: number;
    title: string;
    description: string;
    department_id?: number | null; // Hecho opcional por si acaso
}

// ====================================================================
// TICKET TYPES
// ====================================================================
export type TicketStatus = 'open' | 'in-progress' | 'resolved' | 'closed' | 'reopened';
export type TicketPriority = 'low' | 'medium' | 'high' | 'urgent';

export interface TicketData {
    category_name?: ReactNode; // Debería ser string?
    closure_reason?: string; 
    /** Solo en listados: estado de la autorización de equipamiento */
    authorization_status?: 'pending' | 'approved' | 'rejected' | null;
    
    user_username?: ReactNode; // Este parece ser un tipo antiguo
    id: number;
    title: string;
    description: string;
    status: TicketStatus;
    priority: TicketPriority;
    user_id: number | null;
    category_id: number | null;
    department_id: number | null;
    assigned_to_user_id: number | null;
    /** Agentes adicionales / lista completa de asignados (multi-agente) */
    assignees?: Array<{
        id: number;
        is_primary?: number | boolean;
        username?: string | null;
        first_name?: string | null;
        last_name?: string | null;
        role?: string | null;
    }>;
    assigned_to_user_ids?: number[];
    agent_names?: string | null;
    created_at: string;
    updated_at: string;
    location_id?: number | null;
    depositario_id?: number | string | null;
    
    // Nombres que vienen de los JOINs en el backend
    client_name: string; 
    agent_name: string | null;
    ticket_category_name?: string; // Añadido en AdminTicketDetailPage
    /** Nombre del departamento (JOIN en GET ticket) */
    ticket_department_name?: string | null;
    
    // Propiedades opcionales
    comments?: Comment[];
    attachments?: Attachment[]; // ✅ Esta línea ya estaba, lo cual es bueno
    
    // Otros campos que puedas tener
    closed_at?: string | null;
    resolved_at?: string | null;
    feedback?: Feedback | null;

    /** Opcional: teléfono para contactar al solicitante */
    telefono_contacto?: string | null;

    /** Repositorio GitHub owner/repo (tickets de Desarrollo) */
    github_repo?: string | null;

    /** Flujo Desarrollo */
    subcategoria?: string | null;
    es_tarea_interna?: boolean | number | null;
    horas_estimadas?: number | string | null;
    horas_reales?: number | string | null;
    /** Lista GET: join departments */
    department_name?: string | null;
}

// ====================================================================
// ACTIVITY LOG TYPES
// ====================================================================
export interface ActivityLog {
    id: number;
    user_id: number | null;
    username: string;
    user_role: UserRole | null;
    action_type: string;
    description: string;
    target_type: string | null;
    target_id: number | null;
    old_value: any;
    new_value: any;
    created_at: string;
    user_username?: string;
}

// ====================================================================
// BACAR KEY TYPES
// ====================================================================
export interface BacarKey {
    id: number;
    device_user: string;
    username: string;
    password: string;
    notes: string | null;
    created_at: string;
    updated_at: string;
    created_by_user_id?: number | null;
    created_by_username?: string | null;
}

export type BacarKeyFormData = Omit<BacarKey, 'id' | 'created_at' | 'updated_at' | 'created_by_user_id' | 'created_by_username'>;

// ====================================================================
// REPORT & DASHBOARD TYPES
// ====================================================================
export interface ReportMetrics {
    totalDepartments: ReactNode;
    totalUsers: ReactNode;
    totalTickets: ReactNode;
    ticketsByStatus: { status: TicketStatus; count: number }[];
    ticketsByPriority: { priority: TicketPriority; count: number }[];
    ticketsByDepartment: { departmentName: string; count: number }[];
}

export interface AgentMetrics {
    closedTickets: any;
    resolvedTickets: any;
    inProgressTickets: ReactNode;
    openTickets: ReactNode;
    totalTicketsAssigned: ReactNode;
    assignedTickets: number;
    unassignedTickets: number;
    resolvedByMe: number;
}

// ====================================================================
// NOTIFICATION TYPES
// ====================================================================
export interface Notification {
    id: number;
    user_id: number;
    message: string;
    type: string;
    is_read: boolean;
    related_id: number | null;
    related_type: string | null;
    created_at: string;
}

export type ToastNotificationType = 'success' | 'error' | 'info' | 'warning';

export interface Toast {
    id: number | string;
    message: string;
    type: ToastNotificationType;
}

// ====================================================================
// API & OTHER TYPES
// ====================================================================
export interface ApiResponseError {
    message: string;
    details?: string;
    statusCode?: number;
    code?: string;
}

export interface Feedback {
    id: number;
    ticket_id: number;
    user_id: number;
    rating: number;
    comment: string | null;
    created_at: string;
}

export interface AgentNote {
    id: number;
    content: string;
    updated_at: string;
}

// ====================================================================
// TIPOS DE USUARIO
// ====================================================================
export interface NewUser {
    firstName: string;
    lastName: string;
    email: string;
    password?: string;
    role: UserRole;
    department_id: number | null;
    company_id: number | null;
}

export interface UpdateUser {
    username?: string;
    email?: string;
    password?: string;
    role?: UserRole;
    department_id?: number | null;
    company_id?: number | null;
}
// ====================================================================
// DEPOSITARIOS & MANTENIMIENTO
// ====================================================================
export interface Depositario {
    id: number;
    alias: string;
    company_id: number;
    company_name?: string | null;
    serial_number: string;
    owner?: string | null;
    commercial_action?: 'COMPRADO' | 'ALQUILADO' | 'VENDIDO' | '' | null;
    installed_on?: string | null;
    install_date_source?: 'numero_de_serie' | 'manual' | '' | null;
    location_description: string;
    address: string;
    km_from_base: string;
    duration_trip: string;
    last_maintenance?: string; // Fecha
    lat?: number | string | null;
    lng?: number | string | null;
    maintenance_freq?: number | string;
    open_tickets_count?: number;
}

export interface MaintenanceTask {
    name: string; // "Limpieza", "Clear RAM", etc.
    done: boolean;
    comment: string;
}

export interface MaintenanceRecord {
    id: number;
    depositario_id: number;
    user_id: number;
    username: string; // Del técnico
    first_name?: string;
    last_name?: string;
    companion_name?: string;
    companion_user_id?: number | null;
    performed_by?: 'permaquim' | 'bacar'; // Quién realizó el mantenimiento
    maintenance_date: string;
    tasks_log: MaintenanceTask[]; // JSON parseado
    observations: string;
    created_at: string;
}

// ====================================================================
// TREASURY MACHINES
// ====================================================================
export type TreasuryMachineType =
    | 'Contadora'
    | 'Clasificadora'
    | 'Ensachetadora'
    | 'Selladora'
    | 'Otra';

export type TreasuryMachineStatus = 'operativa' | 'reparacion' | 'baja';

export type MachineMaintenanceType = 'preventivo' | 'correctivo';

export interface TreasuryMachine {
    id: number;
    type: TreasuryMachineType | string;
    brand: string;
    model: string;
    serial_number: string;
    location: string;
    counted_bills: number | null;
    status: TreasuryMachineStatus;
    created_at?: string;
    updated_at?: string;
    last_maintenance_date?: string | null;
}

export interface MachineMaintenance {
    id: number;
    machine_id: number;
    maintenance_type: MachineMaintenanceType;
    maintenance_date?: string | null;
    user_id: number | null;
    user_name?: string | null;
    observations: string;
    previous_status: TreasuryMachineStatus;
    new_status: TreasuryMachineStatus;
    created_at: string;
}

export interface TreasuryMachinesStats {
    operativa: number;
    reparacion: number;
    baja: number;
    byType: { type: string; count: number }[];
}