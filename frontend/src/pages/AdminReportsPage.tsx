import React, { useState, useEffect, useCallback, useRef } from 'react';
import api from '../config/axiosConfig';
import { useAuth } from '../context/AuthContext';
import { ApiResponseError, TicketData, User, Company, Department, TicketCategory } from '../types';
import { isAxiosErrorTypeGuard } from '../utils/typeGuards';
import { Bar, Pie, Line, getElementAtEvent } from 'react-chartjs-2';
import 'chart.js/auto'; 
import type { Chart, ChartData } from 'chart.js'; 
import autoTable from 'jspdf-autotable';
import html2canvas from 'html2canvas';
import { ticketStatusTranslations, ticketPriorityTranslations } from '../utils/traslations';
import { toast } from 'react-toastify';
import { clCard, clInput, clModalPanel, clTd, clTh } from '../utils/cleanLightUi';
import { daysAgoIso, todayIso } from '../utils/formatMinutesDuration';
import AgentReportsTab from '../components/Reports/AgentReportsTab';
import {
    createBrandedPdf,
    brandedTable,
    afterTable,
    drawSectionTitle,
    drawKpiRow,
    drawImage,
    finalizePdf,
    PDF_LAYOUT,
} from '../utils/pdfBrand';

type ReportsTab = 'general' | 'agents';

// ✅ Interfaces corregidas como Arrays
interface TitleBreakdown {
    items: { title: string; count: number }[];
    othersCount: number;
    label: string | null;
}

interface ReportData {
    ticketsByStatus: { status: string; count: number }[];
    ticketsByPriority: { priority: string; count: number }[];
    ticketsByDepartment: { departmentName: string; count: number; departmentId: number }[];
    agentPerformance: {
        agentName: string;
        assignedTickets: number;
        closedTickets: number;
        agentId: number;
        titleBreakdown?: TitleBreakdown | null;
    }[];
    agentResolutionTimes: {
        agentName: string;
        resolvedTickets: number;
        avgResolutionTimeHours: number | null;
        agentId: number;
        titleBreakdown?: TitleBreakdown | null;
    }[];
    ticketsByCategory: { categoryName: string; count: number; categoryId: number }[];
    topClients: { clientName: string; count: number; clientId: number }[];
    ticketsByHour: { hour: number; count: number }[];
}

function titleBreakdownLines(breakdown?: TitleBreakdown | null): string[] {
    if (!breakdown) return [];
    return [
        ...breakdown.items.map((item) => `${item.title}: ${item.count}`),
        ...(breakdown.othersCount > 0
            ? [`Resto de títulos: ${breakdown.othersCount}`]
            : []),
    ];
}

function titleBreakdownText(breakdown?: TitleBreakdown | null): string | null {
    const lines = titleBreakdownLines(breakdown);
    return lines.length > 1 ? lines.join(' · ') : null;
}

const TitleBreakdownList: React.FC<{ breakdown?: TitleBreakdown | null }> = ({
    breakdown,
}) => {
    if (!breakdown || !breakdown.label) return null;

    return (
        <div className="mt-2 mx-auto max-w-sm rounded-lg border border-gray-100 bg-gray-50/80 px-2.5 py-1.5 text-left">
            {breakdown.items.map((item, index) => (
                <div
                    key={`${item.title}-${index}`}
                    className="flex items-center justify-between gap-3 py-0.5 text-[11px] leading-4 text-gray-600"
                >
                    <span className="min-w-0 truncate" title={item.title}>
                        {index + 1}. {item.title}
                    </span>
                    <span className="shrink-0 rounded-full bg-white px-1.5 py-0.5 font-semibold tabular-nums text-gray-700 shadow-sm ring-1 ring-gray-200">
                        {item.count}
                    </span>
                </div>
            ))}
            {breakdown.othersCount > 0 && (
                <div className="mt-1 flex items-center justify-between gap-3 border-t border-gray-200 pt-1 text-[11px] leading-4 text-gray-500">
                    <span>Resto de títulos</span>
                    <span className="shrink-0 font-semibold tabular-nums text-gray-600">
                        {breakdown.othersCount}
                    </span>
                </div>
            )}
        </div>
    );
};

// --- Interface para los datos de los filtros ---
interface FilterOptions {
    agents: User[];
    clients: User[];
    companies: Company[];
    departments: Department[];
    categories: TicketCategory[];
}

// --- Componente para el Modal de Detalles ---
const DetailsModal: React.FC<{ title: string; items: Partial<TicketData>[]; onClose: () => void; loading: boolean }> = ({ title, items, onClose, loading }) => {
    return (
        <div className="fixed inset-0 bg-black bg-opacity-60 flex justify-center items-center z-50 p-4">
            <div className={`${clModalPanel} max-w-2xl p-6`}>
                <h2 className="text-2xl font-bold mb-4 border-b border-gray-100 pb-2 text-gray-900">{title}</h2>
                <div className="max-h-96 overflow-y-auto border-t border-b py-2">
                    {loading ? (
                        <p className="text-center text-gray-500 py-4">Cargando...</p>
                    ) : items.length > 0 ? (
                        <ul className="space-y-2">
                            {items.map((ticket) => (
                                <li key={ticket.id} className="p-2 border-b flex justify-between items-center">
                                    <span>#{ticket.id} - {ticket.title} ({ticket.client_name})</span>
                                    <span className="text-sm text-gray-500">Estado: {ticketStatusTranslations[ticket.status as keyof typeof ticketStatusTranslations] || ticket.status}</span>
                                </li>
                            ))}
                        </ul>
                    ) : (
                        <p className="text-center text-gray-500 py-4">No hay tickets para mostrar.</p>
                    )}
                </div>
                <button type="button" onClick={onClose} className="mt-6 bg-gray-300 hover:bg-gray-400 text-gray-800 font-semibold py-2.5 px-5 rounded-xl w-full">Cerrar</button>
            </div>
        </div>
    );
};


const AdminReportsPage: React.FC = () => {
    const { user } = useAuth();
    const isAgent = user?.role === 'agent';
    const [activeTab, setActiveTab] = useState<ReportsTab>(isAgent ? 'agents' : 'general');
    const [reportData, setReportData] = useState<ReportData | null>(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [isDownloading, setIsDownloading] = useState(false);
    
    const [filters, setFilters] = useState({
        startDate: daysAgoIso(30),
        endDate: todayIso(),
        agentId: '',
        companyId: '',
        departmentId: '',
        categoryId: '',
        clientId: ''
    });
    
    const [filterOptions, setFilterOptions] = useState<FilterOptions>({
        agents: [],
        clients: [],
        companies: [],
        departments: [],
        categories: []
    });

    // Estados para el modal
    const [isModalOpen, setIsModalOpen] = useState(false);
    const [modalContent, setModalContent] = useState<{ title: string; items: TicketData[] }>({ title: '', items: [] });
    const [modalLoading, setModalLoading] = useState(false);

    // Referencias para los gráficos
    const reportContainerRef = useRef<HTMLDivElement>(null);
    const statusChartRef = useRef<Chart<'pie'>>(null);
    const priorityChartRef = useRef<Chart<'bar'>>(null);
    const departmentChartRef = useRef<Chart<'bar'>>(null);
    const categoryChartRef = useRef<Chart<'bar'>>(null);
    const hourChartRef = useRef<Chart<'line'>>(null);
    const agentChartRef = useRef<Chart<'bar'>>(null);

    // Cargar todos los datos para los filtros
    useEffect(() => {
        const fetchFilterData = async () => {
            try {
                const [agentsRes, clientsRes, companiesRes, departmentsRes, categoriesRes] = await Promise.all([
                    api.get('/api/users/agents'),
                    api.get('/api/users?role=client'), 
                    api.get('/api/companies'),
                    api.get('/api/departments'),
                    api.get('/api/tickets/categories')
                ]);
                setFilterOptions({
                    agents: agentsRes.data.data || [],
                    clients: clientsRes.data.data || [],
                    companies: companiesRes.data.data || [],
                    departments: departmentsRes.data.data || [],
                    categories: categoriesRes.data.data || []
                });
            } catch (error) {
                toast.error("No se pudo cargar la data para los filtros.");
            }
        };
        if (user?.role === 'admin') {
            fetchFilterData();
        }
    }, [user]);

    // Cargar datos de reportes
    const fetchReportData = useCallback(async () => {
        setLoading(true);
        setError(null);
        try {
            const params = new URLSearchParams();
            params.append('startDate', filters.startDate);
            params.append('endDate', filters.endDate);
            if (filters.agentId) params.append('agentId', filters.agentId);
            if (filters.companyId) params.append('companyId', filters.companyId);
            if (filters.departmentId) params.append('departmentId', filters.departmentId);
            if (filters.categoryId) params.append('categoryId', filters.categoryId);
            if (filters.clientId) params.append('clientId', filters.clientId);
            
            const res = await api.get(`/api/reports?${params.toString()}`);
            setReportData(res.data.data);
        } catch (err) {
            const message = isAxiosErrorTypeGuard(err) ? (err.response?.data as ApiResponseError)?.message || 'Error al cargar los reportes.' : 'Error inesperado.';
            setError(message);
        } finally {
            setLoading(false);
        }
    }, [filters]);

    useEffect(() => {
        if (user?.role === 'agent') {
            setActiveTab('agents');
        }
    }, [user?.role]);

    useEffect(() => {
        if (user?.role === 'admin' && activeTab === 'general') {
            fetchReportData();
        }
    }, [user, fetchReportData, activeTab]);

    // Mostrar tickets filtrados en modal
    const showFilteredTickets = async (title: string, modalFilters: Record<string, string | string[]>) => {
        setModalLoading(true);
        setIsModalOpen(true);

        try {
            const params = new URLSearchParams();
            // Aplicar filtros globales de la página
            params.append('startDate', filters.startDate);
            params.append('endDate', filters.endDate);
            if (filters.agentId) params.append('agentId', filters.agentId);
            if (filters.companyId) params.append('companyId', filters.companyId);
            if (filters.departmentId) params.append('departmentId', filters.departmentId);
            if (filters.categoryId) params.append('categoryId', filters.categoryId);
            if (filters.clientId) params.append('clientId', filters.clientId);

            // Sobrescribir con filtros específicos del clic
            Object.entries(modalFilters).forEach(([key, value]) => {
                params.delete(key); 
                if (Array.isArray(value)) {
                    value.forEach(v => params.append(key, v));
                } else {
                    params.append(key, value);
                }
            });

            const response = await api.get(`/api/tickets?${params.toString()}`);
            setModalContent({ title: `Tickets: ${title}`, items: response.data.data || [] });
        } catch (error) {
            toast.error('No se pudo cargar la lista de tickets.');
            setIsModalOpen(false);
        } finally {
            setModalLoading(false);
        }
    };
    
    // Click en gráficos
    const handleChartClick = (ref: React.RefObject<Chart<'pie' | 'bar' | 'line'>>, event: React.MouseEvent<HTMLCanvasElement>, type: 'status' | 'priority' | 'department' | 'agentPerformance' | 'category' | 'client' | 'hour') => {
        if (!ref.current || !reportData) return;
        const element = getElementAtEvent(ref.current, event);
        if (!element.length) return;

        const { index } = element[0];
        let modalFilters: Record<string, string> = {};
        let title = '';

        if (type === 'status') {
            const statusKey = reportData.ticketsByStatus[index].status;
            modalFilters = { status: statusKey };
            title = ticketStatusTranslations[statusKey as keyof typeof ticketStatusTranslations] || statusKey;
        } else if (type === 'priority') {
            const priorityKey = reportData.ticketsByPriority[index].priority;
            modalFilters = { priority: priorityKey };
            title = ticketPriorityTranslations[priorityKey as keyof typeof ticketPriorityTranslations] || priorityKey;
        } else if (type === 'department') {
            const deptId = reportData.ticketsByDepartment[index].departmentId;
            modalFilters = { departmentId: String(deptId) };
            title = reportData.ticketsByDepartment[index].departmentName;
        } else if (type === 'category') {
            const catId = reportData.ticketsByCategory[index].categoryId;
            modalFilters = { categoryId: String(catId) };
            title = reportData.ticketsByCategory[index].categoryName;
        } else if (type === 'client') {
            const clientId = reportData.topClients[index].clientId;
            modalFilters = { clientId: String(clientId) }; 
            title = `Cliente: ${reportData.topClients[index].clientName}`;
        } else if (type === 'agentPerformance') {
             const agentId = reportData.agentPerformance[index].agentId;
             modalFilters = { agentId: String(agentId) };
             title = `Agente: ${reportData.agentPerformance[index].agentName}`;
        }
        
        if (Object.keys(modalFilters).length > 0) {
            showFilteredTickets(title, modalFilters);
        }
    };

    // Manejador para los cambios en los filtros
    const handleFilterChange = (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
        setFilters(prev => ({ ...prev, [e.target.name]: e.target.value }));
    };

    const handleGenerateReport = (e: React.FormEvent) => {
        e.preventDefault();
        fetchReportData();
    };

    const handleDownloadPdf = async () => {
        if (!reportData || !reportContainerRef.current) return;
        setIsDownloading(true);
        toast.info("Generando PDF, por favor espera...");
        try {
            const agentName = filters.agentId
                ? filterOptions.agents.find((a) => a.id === parseInt(filters.agentId, 10))
                : null;
            let subtitle = `Rango: ${filters.startDate} a ${filters.endDate}`;
            if (agentName) subtitle += ` | Agente: ${agentName.first_name} ${agentName.last_name}`;

            const totalTickets = reportData.ticketsByStatus.reduce(
                (acc, item) => acc + Number(item.count || 0),
                0
            );
            const generatedBy =
                [user?.first_name, user?.last_name].filter(Boolean).join(' ').trim() || user?.username;

            const doc = await createBrandedPdf({
                title: 'Reporte General del Sistema de Tickets',
                subtitle,
            });
            let y = PDF_LAYOUT.contentTop;

            y = drawKpiRow(doc, [{ label: 'Tickets', value: totalTickets }], y);

            y = drawSectionTitle(doc, 'Tickets por estado', y);
            autoTable(
                doc,
                brandedTable({
                    startY: y,
                    head: [['Estado del Ticket', 'Cantidad']],
                    body: reportData.ticketsByStatus.map((item) => [
                        ticketStatusTranslations[item.status as keyof typeof ticketStatusTranslations] ||
                            item.status,
                        String(item.count),
                    ]),
                    columnStyles: { 1: {halign: 'right' } },
                })
            );
            y = afterTable(doc);

            y = drawSectionTitle(doc, 'Resolución por agente', y);
            autoTable(
                doc,
                brandedTable({
                    startY: y,
                    head: [['Agente', 'Tickets Resueltos', 'Tiempo Promedio (Horas)']],
                    body: reportData.agentResolutionTimes.map((item) => {
                        const breakdown = titleBreakdownText(item.titleBreakdown);
                        const resolvedLabel = breakdown
                            ? `${item.resolvedTickets}\n${breakdown}`
                            : String(item.resolvedTickets);
                        return [
                            item.agentName,
                            resolvedLabel,
                            item.avgResolutionTimeHours !== null
                                ? `${item.avgResolutionTimeHours.toFixed(2)} hs`
                                : 'N/A',
                        ];
                    }),
                    columnStyles: {
                        1: {halign: 'right' },
                        2: {halign: 'right' },
                    },
                })
            );
            y = afterTable(doc);

            y = drawSectionTitle(doc, 'Clientes con más tickets', y);
            autoTable(
                doc,
                brandedTable({
                    startY: y,
                    head: [['Top Clientes', 'Cantidad de Tickets']],
                    body: reportData.topClients.map((item) => [item.clientName, String(item.count)]),
                    columnStyles: { 1: {halign: 'right' } },
                })
            );
            y = afterTable(doc);

            y = drawSectionTitle(doc, 'Problemáticas', y);
            autoTable(
                doc,
                brandedTable({
                    startY: y,
                    head: [['Problemática', 'Cantidad de Tickets']],
                    body: reportData.ticketsByCategory.map((item) => [
                        item.categoryName,
                        String(item.count),
                    ]),
                    columnStyles: { 1: {halign: 'right' } },
                })
            );
            y = afterTable(doc);

            const canvas = await html2canvas(reportContainerRef.current, { scale: 2 });
            const imgData = canvas.toDataURL('image/png');
            y = drawSectionTitle(doc, 'Gráficos', y);
            drawImage(doc, imgData, y, { width: canvas.width, height: canvas.height });

            finalizePdf(doc, `reporte-tickets-${filters.endDate}.pdf`, generatedBy ? { generatedBy } : {});
            toast.success("PDF generado exitosamente!");
        } catch (err) {
            toast.error("No se pudo generar el PDF.");
            console.error(err);
        } finally {
            setIsDownloading(false);
        }
    };

    const showGeneral = !isAgent && activeTab === 'general';

    // --- Definición de Datos para Gráficos (solo pestaña General) ---
    const statusChartData: ChartData<'pie'> = {
        labels: reportData?.ticketsByStatus.map(item => ticketStatusTranslations[item.status as keyof typeof ticketStatusTranslations] || item.status) || [],
        datasets: [{ data: reportData?.ticketsByStatus.map(item => item.count) || [], backgroundColor: ['#3B82F6', '#6B7280', '#F59E0B', '#10B981', '#8B5CF6', '#EF4444'] }],
    };
    const priorityChartData: ChartData<'bar'> = {
        labels: reportData?.ticketsByPriority.map(item => ticketPriorityTranslations[item.priority as keyof typeof ticketPriorityTranslations] || item.priority) || [],
        datasets: [{ label: 'Tickets', data: reportData?.ticketsByPriority.map(item => item.count) || [], backgroundColor: ['#10B981', '#F59E0B', '#EF4444', '#DC2626'] }],
    };
    const departmentChartData: ChartData<'bar'> = {
        labels: reportData?.ticketsByDepartment.map(item => item.departmentName) || [],
        datasets: [{ label: 'Tickets', data: reportData?.ticketsByDepartment.map(item => item.count) || [], backgroundColor: '#14B8A6' }],
    };
    
    const categoryChartData: ChartData<'bar'> = {
        labels: reportData?.ticketsByCategory.map(item => item.categoryName) || [],
        datasets: [{ label: 'Tickets', data: reportData?.ticketsByCategory.map(item => item.count) || [], backgroundColor: '#8B5CF6' }],
    };

    const ticketsByHourData = Array(24).fill(0);
    reportData?.ticketsByHour.forEach(item => {
        ticketsByHourData[item.hour] = item.count;
    });
    const hourChartData: ChartData<'line'> = {
        labels: Array.from({ length: 24 }, (_, i) => `${i}:00`),
        datasets: [{
            label: 'Tickets Creados',
            data: ticketsByHourData,
            fill: true,
            backgroundColor: 'rgba(59, 130, 246, 0.2)',
            borderColor: 'rgba(59, 130, 246, 1)',
            tension: 0.3
        }],
    };

    const agentChartData: ChartData<'bar'> = {
        labels: reportData?.agentPerformance.map(item => item.agentName) || [],
        datasets: [
            { label: 'Asignados', data: reportData?.agentPerformance.map(item => item.assignedTickets) || [], backgroundColor: '#10B981' },
            {
                label: 'Cerrados',
                data: reportData?.agentPerformance.map(item => item.closedTickets) || [],
                backgroundColor: '#6366F1',
            },
        ],
    };

    const agentChartOptions = {
        maintainAspectRatio: false,
        plugins: {
            tooltip: {
                callbacks: {
                    afterLabel: (ctx: { datasetIndex: number; dataIndex: number }) => {
                        if (ctx.datasetIndex !== 1 || !reportData) return '';
                        const agent = reportData.agentPerformance[ctx.dataIndex];
                        return titleBreakdownLines(agent?.titleBreakdown);
                    },
                },
            },
        },
    };

    return (
        <>
            <div className="container mx-auto p-4 sm:p-6 lg:p-8">
                <div className="flex flex-col sm:flex-row justify-between sm:items-center gap-4 mb-6">
                    <h1 className="text-2xl sm:text-3xl font-bold text-gray-900 tracking-tight">Reportes Avanzados</h1>
                    {showGeneral && (
                        <button type="button" onClick={handleDownloadPdf} disabled={isDownloading || !reportData} className="bg-red-600 hover:bg-red-700 text-white font-semibold py-2.5 px-5 rounded-xl shadow-sm self-start sm:self-center disabled:opacity-60">
                            {isDownloading ? 'Generando...' : 'Descargar Reporte PDF'}
                        </button>
                    )}
                </div>

                {!isAgent && (
                    <div className="flex gap-1 mb-6 border-b border-gray-200">
                        <button
                            type="button"
                            onClick={() => setActiveTab('general')}
                            className={`px-4 py-2.5 text-sm font-semibold border-b-2 -mb-px transition-colors ${
                                activeTab === 'general'
                                    ? 'border-blue-600 text-blue-700'
                                    : 'border-transparent text-gray-500 hover:text-gray-800'
                            }`}
                        >
                            General
                        </button>
                        <button
                            type="button"
                            onClick={() => setActiveTab('agents')}
                            className={`px-4 py-2.5 text-sm font-semibold border-b-2 -mb-px transition-colors ${
                                activeTab === 'agents'
                                    ? 'border-blue-600 text-blue-700'
                                    : 'border-transparent text-gray-500 hover:text-gray-800'
                            }`}
                        >
                            Por agente
                        </button>
                    </div>
                )}

                {(isAgent || activeTab === 'agents') && <AgentReportsTab />}

                {showGeneral && (
                    <>
                        {loading && <div className="p-8 text-center">Cargando reportes...</div>}
                        {!loading && error && <div className="p-8 text-center text-red-500">{error}</div>}
                        {!loading && !error && !reportData && (
                            <div className="p-8 text-center">No se encontraron datos.</div>
                        )}
                        {!loading && !error && reportData && (
                            <>
                <div className={`${clCard} p-6 mb-8`}>
                    <form onSubmit={handleGenerateReport} className="space-y-4">
                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                            <div>
                                <label htmlFor="startDate" className="block text-sm font-medium text-gray-700">Desde</label>
                                <input type="date" name="startDate" id="startDate" value={filters.startDate} onChange={handleFilterChange} className={`mt-1 block w-full ${clInput}`}/>
                            </div>
                            <div>
                                <label htmlFor="endDate" className="block text-sm font-medium text-gray-700">Hasta</label>
                                <input type="date" name="endDate" id="endDate" value={filters.endDate} onChange={handleFilterChange} className={`mt-1 block w-full ${clInput}`}/>
                            </div>
                            <div>
                                <label htmlFor="agentId" className="block text-sm font-medium text-gray-700">Agente</label>
                                <select name="agentId" id="agentId" value={filters.agentId} onChange={handleFilterChange} className={`mt-1 block w-full ${clInput}`}>
                                    <option value="">Todos los Agentes</option>
                                    {filterOptions.agents.map(agent => (
                                        <option key={agent.id} value={agent.id}>
                                            {agent.first_name && agent.last_name ? `${agent.first_name} ${agent.last_name}` : agent.username}
                                        </option>
                                    ))}
                                </select>
                            </div>
                            <div>
                                <label htmlFor="clientId" className="block text-sm font-medium text-gray-700">Cliente</label>
                                <select name="clientId" id="clientId" value={filters.clientId} onChange={handleFilterChange} className={`mt-1 block w-full ${clInput}`}>
                                    <option value="">Todos los Clientes</option>
                                    {filterOptions.clients.map(client => (
                                        <option key={client.id} value={client.id}>
                                            {client.first_name && client.last_name ? `${client.first_name} ${client.last_name}` : client.username}
                                        </option>
                                    ))}
                                </select>
                            </div>
                            <div>
                                <label htmlFor="companyId" className="block text-sm font-medium text-gray-700">Empresa</label>
                                <select name="companyId" id="companyId" value={filters.companyId} onChange={handleFilterChange} className={`mt-1 block w-full ${clInput}`}>
                                    <option value="">Todas las Empresas</option>
                                    {filterOptions.companies.map(company => (
                                        <option key={company.id} value={company.id}>{company.name}</option>
                                    ))}
                                </select>
                            </div>
                            <div>
                                <label htmlFor="departmentId" className="block text-sm font-medium text-gray-700">Departamento</label>
                                <select name="departmentId" id="departmentId" value={filters.departmentId} onChange={handleFilterChange} className={`mt-1 block w-full ${clInput}`}>
                                    <option value="">Todos los Departamentos</option>
                                    {filterOptions.departments.map(dept => (
                                        <option key={dept.id} value={dept.id}>{dept.name}</option>
                                    ))}
                                </select>
                            </div>
                            <div>
                                <label htmlFor="categoryId" className="block text-sm font-medium text-gray-700">Problemática (Categoría)</label>
                                <select name="categoryId" id="categoryId" value={filters.categoryId} onChange={handleFilterChange} className={`mt-1 block w-full ${clInput}`}>
                                    <option value="">Todas las Categorías</option>
                                    {filterOptions.categories.map(cat => (
                                        <option key={cat.id} value={cat.id}>{cat.name}</option>
                                    ))}
                                </select>
                            </div>
                        </div>
                        <div className="flex justify-end">
                            <button type="submit" disabled={loading} className="bg-blue-600 text-white px-6 py-2.5 rounded-xl font-semibold shadow-sm hover:bg-blue-700 disabled:bg-gray-400">
                                {loading ? 'Generando...' : 'Generar Reporte'}
                            </button>
                        </div>
                    </form>
                </div>

                {/* Contenedor de Gráficos y Tablas */}
                <div className="space-y-8">
                
                    <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
                        <div className={`${clCard} p-6 cursor-pointer`}>
                            <h2 className="text-xl font-bold text-gray-800 mb-4 text-center border-b border-gray-100 pb-2">Tickets por Estado</h2>
                            <div className="h-80 flex justify-center">
                                <Pie 
                                    ref={statusChartRef}
                                    data={statusChartData} 
                                    options={{ maintainAspectRatio: false, plugins: { legend: { position: 'right' } } }}
                                    onClick={(e) => handleChartClick(statusChartRef, e, 'status')}
                                />
                            </div>
                        </div>
                        <div className={`${clCard} p-6 cursor-pointer`}>
                            <h2 className="text-xl font-bold text-gray-800 mb-4 text-center border-b border-gray-100 pb-2">Tickets por Prioridad</h2>
                            <div className="h-80 flex justify-center">
                                <Bar 
                                    ref={priorityChartRef}
                                    data={priorityChartData} 
                                    options={{ maintainAspectRatio: false, plugins: { legend: { display: false } } }}
                                    onClick={(e) => handleChartClick(priorityChartRef, e, 'priority')}
                                />
                            </div>
                        </div>
                        <div className={`${clCard} p-6 cursor-pointer`}>
                            <h2 className="text-xl font-bold text-gray-800 mb-4 text-center border-b border-gray-100 pb-2">Tickets por Departamento</h2>
                            <div className="h-80">
                                <Bar 
                                    ref={departmentChartRef}
                                    data={departmentChartData} 
                                    options={{ maintainAspectRatio: false, plugins: { legend: { display: false } } }} 
                                    onClick={(e) => handleChartClick(departmentChartRef, e, 'department')}
                                />
                            </div>
                        </div>
                    </div>

                    <div className={`${clCard} p-6`}>
                        <h2 className="text-xl font-bold text-gray-800 mb-4 text-center border-b border-gray-100 pb-2">Tickets por Hora del Día (0-23hs)</h2>
                        <div className="h-80">
                            <Line 
                                ref={hourChartRef}
                                data={hourChartData}
                                options={{ maintainAspectRatio: false, plugins: { legend: { display: false } } }}
                            />
                        </div>
                    </div>

                    <div ref={reportContainerRef} className="grid grid-cols-1 lg:grid-cols-2 gap-8">
                        <div className={`${clCard} p-6 cursor-pointer`}>
                            <h2 className="text-xl font-bold text-gray-800 mb-4 text-center border-b border-gray-100 pb-2">Top 10 Problemáticas</h2>
                            <div className="h-80">
                                <Bar 
                                    ref={categoryChartRef}
                                    data={categoryChartData}
                                    options={{ maintainAspectRatio: false, indexAxis: 'y', plugins: { legend: { display: false } } }}
                                    onClick={(e) => handleChartClick(categoryChartRef, e, 'category')}
                                />
                            </div>
                        </div>
                        
                        <div className={`${clCard} p-6 cursor-pointer`}>
                            <h2 className="text-xl font-bold text-gray-800 mb-4 text-center border-b border-gray-100 pb-2">Rendimiento por Agente</h2>
                            <div className="h-80">
                                <Bar
                                    ref={agentChartRef}
                                    data={agentChartData}
                                    options={agentChartOptions}
                                    onClick={(e) => handleChartClick(agentChartRef, e, 'agentPerformance')}
                                />
                            </div>
                        </div>
                    </div>

                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
                        <div className={`${clCard} overflow-hidden`}>
                            <h2 className="text-xl font-semibold p-6 border-b border-gray-100 text-gray-900">Tiempo de Resolución por Agente</h2>
                            <table className="min-w-full divide-y divide-gray-100">
                                <thead className="bg-gray-50/90">
                                    <tr>
                                        <th className={clTh}>Agente</th>
                                        <th className={`${clTh} text-center`}>Tickets Resueltos</th>
                                        <th className={`${clTh} text-center`}>Tiempo Promedio (Horas)</th>
                                    </tr>
                                </thead>
                                <tbody className="bg-white divide-y divide-gray-100">
                                    {reportData.agentResolutionTimes.map((agent) => {
                                        return (
                                            <tr key={agent.agentId} className="hover:bg-gray-50/80 transition-colors">
                                                <td className={`${clTd} font-medium text-gray-900`}>{agent.agentName}</td>
                                                <td className={`${clTd} min-w-[260px] text-center text-gray-700`}>
                                                    <div className="font-semibold tabular-nums text-gray-900">
                                                        {agent.resolvedTickets}
                                                    </div>
                                                    <TitleBreakdownList breakdown={agent.titleBreakdown} />
                                                </td>
                                                <td className={`${clTd} text-center text-gray-700 font-bold`}>
                                                    {agent.avgResolutionTimeHours !== null
                                                        ? `${agent.avgResolutionTimeHours.toFixed(2)} hs`
                                                        : 'N/A'}
                                                </td>
                                            </tr>
                                        );
                                    })}
                                </tbody>
                            </table>
                        </div>
                        
                        <div className={`${clCard} overflow-hidden`}>
                            <h2 className="text-xl font-semibold p-6 border-b border-gray-100 text-gray-900">Top 10 Clientes (por Tickets Creados)</h2>
                            <table className="min-w-full divide-y divide-gray-100">
                                <thead className="bg-gray-50/90">
                                    <tr>
                                        <th className={clTh}>Cliente</th>
                                        <th className={`${clTh} text-center`}>Tickets Creados</th>
                                    </tr>
                                </thead>
                                <tbody className="bg-white divide-y divide-gray-100">
                                    {reportData.topClients.map(client => (
                                        <tr key={client.clientId} 
                                            className="hover:bg-gray-50/80 cursor-pointer transition-colors" 
                                            onClick={() => showFilteredTickets(`Tickets de ${client.clientName}`, { clientId: String(client.clientId) })}
                                        >
                                            <td className={`${clTd} font-medium text-gray-900`}>{client.clientName}</td>
                                            <td className={`${clTd} text-center text-gray-700 font-bold`}>{client.count}</td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    </div>

                </div>
                            </>
                        )}
                    </>
                )}
            </div>
            
            {isModalOpen && <DetailsModal title={modalContent.title} items={modalContent.items} onClose={() => setIsModalOpen(false)} loading={modalLoading} />}
        </>
    );
};

export default AdminReportsPage;