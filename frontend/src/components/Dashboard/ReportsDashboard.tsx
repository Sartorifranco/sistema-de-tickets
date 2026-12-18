import React, { useState, useEffect, useCallback } from 'react';
import api from '../../config/axiosConfig';
import { useAuth } from '../../context/AuthContext';
import { ReportMetrics, ApiResponseError } from '../../types';
import { isAxiosErrorTypeGuard } from '../../utils/typeGuards';
import { Bar, Pie } from 'react-chartjs-2';
import { Chart as ChartJS, CategoryScale, LinearScale, BarElement, Title, Tooltip, Legend, ArcElement } from 'chart.js';
import autoTable from 'jspdf-autotable';
import { ticketStatusTranslations } from '../../utils/traslations';
import { toast } from 'react-toastify';
import { clCard } from '../../utils/cleanLightUi';
import {
    createBrandedPdf,
    brandedTable,
    afterTable,
    drawSectionTitle,
    drawKpiRow,
    finalizePdf,
    PDF_LAYOUT,
} from '../../utils/pdfBrand';

ChartJS.register(CategoryScale, LinearScale, BarElement, Title, Tooltip, Legend, ArcElement);

interface CompanyReportData {
    companyName: string;
    ticketCount: number;
}
interface AgentReportData {
    username: string;
    assignedTickets: number;
    closedTickets: number;
}

const AdminReportsPage: React.FC = () => {
    const { user } = useAuth();
    const [metrics, setMetrics] = useState<ReportMetrics | null>(null);
    const [companyReport, setCompanyReport] = useState<CompanyReportData[]>([]);
    const [agentReport, setAgentReport] = useState<AgentReportData[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [isDownloading, setIsDownloading] = useState(false);

    const fetchReportData = useCallback(async () => {
        setLoading(true);
        setError(null);
        try {
            const [metricsRes, companiesRes, agentsRes] = await Promise.all([
                api.get('/api/reports/metrics'),
                api.get('/api/reports/companies'),
                api.get('/api/reports/agents')
            ]);
            setMetrics(metricsRes.data.data);
            setCompanyReport(companiesRes.data.data);
            setAgentReport(agentsRes.data.data);
        } catch (err) {
            const message = isAxiosErrorTypeGuard(err) ? (err.response?.data as ApiResponseError)?.message || 'Error al cargar los reportes.' : 'Error inesperado.';
            setError(message);
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        if (user?.role === 'admin') {
            fetchReportData();
        }
    }, [user, fetchReportData]);

    const handleDownloadPdf = async () => {
        if (!metrics) return;
        setIsDownloading(true);
        toast.info("Generando PDF, por favor espera...");

        try {
            const totalTickets = metrics.ticketsByStatus.reduce((acc, item) => acc + Number(item.count || 0), 0);
            const generatedBy = [user?.first_name, user?.last_name].filter(Boolean).join(' ').trim() || user?.username;

            const doc = await createBrandedPdf({
                title: 'Reporte General del Sistema de Tickets',
                subtitle: `Generado el ${new Date().toLocaleDateString('es-AR')}`,
            });
            let y = PDF_LAYOUT.contentTop;

            y = drawKpiRow(doc, [
                { label: 'Tickets', value: totalTickets },
                { label: 'Empresas', value: companyReport.length },
                { label: 'Agentes', value: agentReport.length },
            ], y);

            y = drawSectionTitle(doc, 'Tickets por estado', y);
            autoTable(doc, brandedTable({
                startY: y,
                head: [['Estado', 'Cantidad']],
                body: metrics.ticketsByStatus.map((item) => [
                    ticketStatusTranslations[item.status as keyof typeof ticketStatusTranslations] || item.status,
                    String(item.count),
                ]),
                columnStyles: { 1: { halign: 'right' } },
            }));
            y = afterTable(doc);

            y = drawSectionTitle(doc, 'Tickets por empresa', y);
            autoTable(doc, brandedTable({
                startY: y,
                head: [['Empresa', 'Cantidad']],
                body: companyReport.map((item) => [item.companyName, String(item.ticketCount)]),
                columnStyles: { 1: { halign: 'right' } },
            }));
            y = afterTable(doc);

            y = drawSectionTitle(doc, 'Rendimiento por agente', y);
            autoTable(doc, brandedTable({
                startY: y,
                head: [['Agente', 'Asignados', 'Cerrados']],
                body: agentReport.map((item) => [
                    item.username,
                    String(item.assignedTickets),
                    String(item.closedTickets),
                ]),
                columnStyles: {
                    1: { halign: 'right' },
                    2: { halign: 'right' },
                },
            }));

            const stamp = new Date().toISOString().split('T')[0];
            finalizePdf(doc, `reporte-completo-${stamp}.pdf`, generatedBy ? { generatedBy } : {});
        } catch (err) {
            toast.error("No se pudo generar el PDF.");
            console.error(err);
        } finally {
            setIsDownloading(false);
        }
    };

    if (loading) return <div className="p-8 text-center">Cargando reportes...</div>;
    if (error) return <div className="p-8 text-center text-red-500">Error: {error}</div>;
    if (!metrics) return <div className="p-8 text-center">No se encontraron datos.</div>;

    const statusChartData = {
        labels: metrics.ticketsByStatus.map(item => ticketStatusTranslations[item.status as keyof typeof ticketStatusTranslations] || item.status),
        datasets: [{ data: metrics.ticketsByStatus.map(item => item.count), backgroundColor: ['#3B82F6', '#6B7280', '#F59E0B', '#10B981', '#8B5CF6'] }],
    };
    const companyChartData = {
        labels: companyReport.map(item => item.companyName),
        datasets: [{ label: 'Tickets', data: companyReport.map(item => item.ticketCount), backgroundColor: '#3B82F6' }],
    };
    const agentChartData = {
        labels: agentReport.map(item => item.username),
        datasets: [
            { label: 'Asignados', data: agentReport.map(item => item.assignedTickets), backgroundColor: '#10B981' },
            { label: 'Cerrados', data: agentReport.map(item => item.closedTickets), backgroundColor: '#8B5CF6' },
        ],
    };

    return (
        <div className="container mx-auto p-4 sm:p-6 lg:p-8">
            <div className="flex flex-col sm:flex-row justify-between sm:items-center gap-4 mb-6">
                <h1 className="text-2xl sm:text-3xl font-bold text-gray-900 tracking-tight">Reportes Avanzados</h1>
                <button 
                    type="button"
                    onClick={handleDownloadPdf} 
                    disabled={isDownloading} 
                    className="bg-red-600 hover:bg-red-700 text-white font-semibold py-2.5 px-5 rounded-xl shadow-sm self-start sm:self-center disabled:opacity-60"
                >
                    {isDownloading ? 'Generando...' : 'Descargar Reporte PDF'}
                </button>
            </div>
            
            <div className="space-y-8 bg-slate-50/80 p-4 sm:p-6 rounded-2xl border border-gray-100">
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
                    <div className={`${clCard} p-6`}>
                        <h2 className="text-xl font-bold text-gray-800 mb-4 text-center border-b border-gray-100 pb-2">Tickets por Estado</h2>
                        <div className="h-80 flex justify-center"><Pie data={statusChartData} options={{ maintainAspectRatio: false, plugins: { legend: { position: 'right' } } }} /></div>
                    </div>
                    <div className={`${clCard} p-6`}>
                        <h2 className="text-xl font-bold text-gray-800 mb-4 text-center border-b border-gray-100 pb-2">Tickets por Empresa</h2>
                        <div className="h-80"><Bar data={companyChartData} options={{ maintainAspectRatio: false, plugins: { legend: { display: false } } }} /></div>
                    </div>
                </div>
                <div className={`${clCard} p-6`}>
                    <h2 className="text-xl font-bold text-gray-800 mb-4 text-center border-b border-gray-100 pb-2">Rendimiento por Agente</h2>
                    <div className="h-80"><Bar data={agentChartData} options={{ maintainAspectRatio: false }} /></div>
                </div>
            </div>
        </div>
    );
};

export default AdminReportsPage;
