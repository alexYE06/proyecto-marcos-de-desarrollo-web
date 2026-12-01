import { apiGet, apiPost, apiPut, apiPatch } from './core/api.js';
import { exigirRoles, limpiarSesion, abrirComprobante } from './core/session.js';
import { escaparHtml, moneda, badgeEstadoVenta, badgeEstadoViaje } from './core/formatters.js';

let ventasGlobalCache = [];
let viajesAdminCache = [];
let terminalesAdminCache = [];
let rutasAdminCache = [];
let busesAdminCache = [];
let empleadosAdminCache = [];
let usuariosAdminCache = [];
let cuponesAdminCache = [];
let reclamosAdminCache = [];
let auditoriaCache = [];

document.addEventListener('DOMContentLoaded', async () => {
    const sesion = exigirRoles(['ADMIN']);
    if (!sesion) return;

    document.getElementById('adminUsuarioHeader').innerHTML =
        `<i class="bi bi-shield-lock-fill text-warning"></i> ${escaparHtml(sesion.nombreCompleto || sesion.nombre)}`;

    configurarNavegacionSidebar();
    configurarFormulariosAdmin();

    document.getElementById('btnLogoutAdmin')?.addEventListener('click', async () => {
        try { await apiPost('/auth/logout'); } catch {}
        limpiarSesion();
        window.location.href = 'index.html';
    });

    await recargarTodoAdmin();
});

function configurarNavegacionSidebar() {
    document.querySelectorAll('#menuAdminSidebar [data-vista]').forEach(btn => {
        btn.addEventListener('click', () => activarVista(btn.dataset.vista));
    });
}

function activarVista(nombreVista) {
    document.querySelectorAll('#menuAdminSidebar [data-vista]').forEach(b => {
        b.classList.toggle('active', b.dataset.vista === nombreVista);
    });
    document.querySelectorAll('main [data-seccion]').forEach(sec => {
        sec.classList.toggle('d-none', sec.dataset.seccion !== nombreVista);
    });
    if (nombreVista === 'auditoria') cargarAuditoria();
    if (nombreVista === 'reclamos') cargarReclamosAdmin();
}

async function recargarTodoAdmin() {
    await Promise.all([
        cargarDashboard(),
        cargarVentasAdmin(),
        cargarCatalogosOperativos(),
        cargarUsuariosYCupones(),
        cargarReclamosAdmin(),
        cargarAuditoria()
    ]);
}

// ==================== 1. DASHBOARD Y CSV ====================

async function cargarDashboard() {
    try {
        const d = await apiGet('/admin/dashboard');
        document.getElementById('kpiIngresosTotales').textContent = moneda(d.ingresosTotales);
        document.getElementById('kpiSubCanales').textContent = `Web: ${moneda(d.ingresosWeb)} · Ventanilla: ${moneda(d.ingresosVentanilla)}`;
        document.getElementById('kpiBoletos').textContent = `${d.boletosVendidos} boletos`;
        document.getElementById('kpiOperaciones').textContent = `${d.ventasConfirmadas} ventas activas`;
        document.getElementById('kpiFlota').textContent = `${d.busesActivos} / ${d.totalBuses} buses`;
        document.getElementById('kpiViajesRutas').textContent = `${d.totalRutas} rutas · ${d.totalViajes} salidas`;
        document.getElementById('kpiPendientesAnular').textContent = d.solicitudesAnulacionPendientes;
        document.getElementById('kpiTotalAnuladas').textContent = `${d.ventasAnuladas} anuladas históricas`;

        const badgeSide = document.getElementById('badgePendientesSidebar');
        if (d.solicitudesAnulacionPendientes > 0) {
            badgeSide.textContent = d.solicitudesAnulacionPendientes;
            badgeSide.classList.remove('d-none');
        } else {
            badgeSide.classList.add('d-none');
        }

        renderizarMapaKpi('tablaKpiRutas', d.ingresosPorRuta, 'Sin ventas registradas');
        renderizarMapaKpi('tablaKpiMetodos', d.ingresosPorMetodo, 'Sin cobros registrados');
        renderizarMapaKpi('tablaKpiVendedores', d.rankingVendedores, 'Sin ventas en ventanilla aún');
    } catch (err) {
        console.error('Error dashboard:', err);
    }
}

function renderizarMapaKpi(containerId, objeto, vacioTexto) {
    const el = document.getElementById(containerId);
    const entradas = Object.entries(objeto || {});
    if (!entradas.length) {
        el.innerHTML = `<div class="text-muted py-3 text-center">${escaparHtml(vacioTexto)}</div>`;
        return;
    }
    el.innerHTML = entradas.map(([clave, valor]) => `
        <div class="d-flex justify-content-between align-items-center py-2 border-bottom">
            <span class="fw-semibold text-dark">${escaparHtml(clave)}</span>
            <span class="badge bg-primary-subtle text-primary fs-6">${moneda(valor)}</span>
        </div>`).join('');
}

function exportarVentasCSV() {
    if (!ventasGlobalCache.length) return alert('No hay ventas para exportar.');
    const cabeceras = ['ID', 'Reserva', 'Serie', 'Canal', 'AtendidoPor', 'Origen', 'Destino', 'Salida', 'Estado', 'MetodoPago', 'TotalPEN', 'MotivoAnulacion'];
    const filas = ventasGlobalCache.map(v => [
        v.idVenta, v.codigoReserva, v.serieNumero, v.canalVenta,
        `"${(v.vendedorNombre || '').replace(/"/g, '""')}"`,
        v.origenCiudad, v.destinoCiudad, `"${v.fechaHoraSalida}"`,
        v.estadoPago, v.metodoPago, v.montoTotal,
        `"${(v.motivoAnulacion || '').replace(/"/g, '""')}"`
    ].join(','));
    descargarCsv(`reporte_ventas_urbanride_${new Date().toISOString().slice(0, 10)}.csv`, [cabeceras.join(','), ...filas]);
}

function exportarAuditoriaCSV() {
    if (!auditoriaCache.length) return alert('No hay registros de auditoría para exportar.');
    const cabeceras = ['ID', 'FechaHora', 'Actor', 'Rol', 'Modulo', 'Accion', 'Entidad', 'IdEntidad', 'Descripcion', 'Motivo'];
    const filas = auditoriaCache.map(a => [
        a.idAuditoria, `"${a.fechaHora}"`, `"${(a.actorNombre || '').replace(/"/g, '""')}"`,
        a.actorRol, a.modulo, a.accion, a.entidad, `"${a.idEntidad || ''}"`,
        `"${(a.descripcion || '').replace(/"/g, '""')}"`, `"${(a.motivo || '').replace(/"/g, '""')}"`
    ].join(','));
    descargarCsv(`bitacora_auditoria_urbanride_${new Date().toISOString().slice(0, 10)}.csv`, [cabeceras.join(','), ...filas]);
}

function descargarCsv(nombreArchivo, lineas) {
    const csv = '\uFEFF' + lineas.join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = nombreArchivo;
    link.click();
}

// ==================== 2. AUDITORÍA DE VENTAS Y ANULACIONES ====================

async function cargarVentasAdmin() {
    const estado = document.getElementById('filtroEstadoVentasAdmin')?.value || '';
    const canal = document.getElementById('filtroCanalVentasAdmin')?.value || '';
    const tbody = document.getElementById('tablaAdminVentas');

    try {
        const params = new URLSearchParams();
        if (estado) params.set('estado', estado);
        if (canal) params.set('canal', canal);
        ventasGlobalCache = await apiGet(`/admin/ventas?${params.toString()}`);

        if (!ventasGlobalCache.length) {
            tbody.innerHTML = '<tr><td colspan="7" class="text-center text-muted py-4">No hay ventas con los filtros seleccionados.</td></tr>';
            return;
        }

        tbody.innerHTML = ventasGlobalCache.map(v => {
            const pasajerosHtml = (v.boletos || [])
                .map(b => `<span class="badge bg-dark me-1">A${b.numeroAsiento}</span>${escaparHtml(b.pasajeroNombreCompleto)}`)
                .join('<br>');

            const esSolicitud = v.estadoPago === 'ANULACION_SOLICITADA';
            const esPagado = v.estadoPago === 'PAGADO';

            return `
                <tr class="${esSolicitud ? 'table-warning' : ''}">
                    <td>
                        <div class="fw-bold font-monospace">${escaparHtml(v.codigoReserva)}</div>
                        <small class="text-muted">${escaparHtml(v.serieNumero)} · ${escaparHtml(v.fechaVenta)}</small>
                    </td>
                    <td>
                        <span class="badge ${v.canalVenta === 'WEB' ? 'bg-info text-dark' : 'bg-secondary'}">${escaparHtml(v.canalVenta)}</span>
                        <div class="small text-muted mt-1">${escaparHtml(v.vendedorNombre)}</div>
                    </td>
                    <td>
                        <div class="fw-semibold">${escaparHtml(v.origenCiudad)} → ${escaparHtml(v.destinoCiudad)}</div>
                        <small class="text-muted">${escaparHtml(v.fechaHoraSalida)}</small>
                    </td>
                    <td class="small">${pasajerosHtml}</td>
                    <td class="text-center">
                        ${badgeEstadoVenta(v.estadoPago)}
                        ${v.motivoAnulacion ? `<div class="small text-muted mt-1">${escaparHtml(v.motivoAnulacion)}</div>` : ''}
                        ${v.solicitanteAnulacionNombre ? `<div class="small text-dark fw-semibold">Solicita: ${escaparHtml(v.solicitanteAnulacionNombre)}</div>` : ''}
                        ${v.autorizadorAnulacionNombre ? `<div class="small text-danger fw-semibold">Autorizó: ${escaparHtml(v.autorizadorAnulacionNombre)} (${escaparHtml(v.fechaAnulacion || '')})</div>` : ''}
                    </td>
                    <td class="text-end fw-bold">${moneda(v.montoTotal)}</td>
                    <td class="text-center">
                        <div class="d-flex flex-wrap justify-content-center gap-1">
                            <button type="button" class="btn btn-outline-primary btn-sm" title="Ver Boleta / QR" data-adm-boleta="${v.idVenta}">
                                <i class="bi bi-file-earmark-pdf"></i>
                            </button>
                            ${esSolicitud ? `
                                <button type="button" class="btn btn-danger btn-sm fw-bold" data-adm-aprobar-anulacion="${v.idVenta}">
                                    Aprobar Anulación
                                </button>
                                <button type="button" class="btn btn-outline-secondary btn-sm" data-adm-rechazar-anulacion="${v.idVenta}">
                                    Rechazar
                                </button>` : ''}
                            ${esPagado ? `
                                <button type="button" class="btn btn-outline-danger btn-sm" data-adm-anular-directo="${v.idVenta}">
                                    Anular (Auditado)
                                </button>` : ''}
                        </div>
                    </td>
                </tr>`;
        }).join('');

        tbody.querySelectorAll('[data-adm-boleta]').forEach(btn => {
            btn.addEventListener('click', () => {
                const v = ventasGlobalCache.find(x => String(x.idVenta) === btn.dataset.admBoleta);
                if (v) abrirComprobante(v);
            });
        });

        tbody.querySelectorAll('[data-adm-aprobar-anulacion]').forEach(btn => {
            btn.addEventListener('click', async () => {
                if (!confirm('¿Aprobar la anulación, liberar asientos y dejar registro en la Bitácora de Auditoría?')) return;
                await apiPost(`/admin/ventas/${btn.dataset.admAprobarAnulacion}/anular`, {});
                await recargarTodoAdmin();
            });
        });

        tbody.querySelectorAll('[data-adm-rechazar-anulacion]').forEach(btn => {
            btn.addEventListener('click', async () => {
                const obs = prompt('Motivo de rechazo de la solicitud (quedará en auditoría):') || 'Rechazada por Administración';
                await apiPost(`/admin/ventas/${btn.dataset.admRechazarAnulacion}/rechazar-anulacion`, { motivo: obs });
                await recargarTodoAdmin();
            });
        });

        tbody.querySelectorAll('[data-adm-anular-directo]').forEach(btn => {
            btn.addEventListener('click', async () => {
                const motivo = prompt('Motivo OBLIGATORIO de auditoría para anular esta venta y liberar asientos:');
                if (!motivo || !motivo.trim()) return;
                await apiPost(`/admin/ventas/${btn.dataset.admAnularDirecto}/anular`, { motivo: motivo.trim() });
                await recargarTodoAdmin();
            });
        });
    } catch (err) {
        tbody.innerHTML = `<tr><td colspan="7" class="text-danger text-center py-4">${escaparHtml(err.message)}</td></tr>`;
    }
}

// ==================== 3, 4 y 5. OPERACIONES, FLOTA Y TRIPULACIÓN (CRUD COMPLETO + AUDITORÍA) ====================

async function cargarCatalogosOperativos() {
    const [terminales, rutas, buses, empleados, viajes] = await Promise.all([
        apiGet('/admin/terminales'),
        apiGet('/admin/rutas'),
        apiGet('/admin/buses'),
        apiGet('/admin/empleados'),
        apiGet('/admin/viajes')
    ]);

    terminalesAdminCache = terminales;
    rutasAdminCache = rutas;
    busesAdminCache = buses;
    empleadosAdminCache = empleados;
    viajesAdminCache = viajes;

    // 1. Terminales (Editar + Baja auditada)
    document.getElementById('tablaAdminTerminales').innerHTML = terminales.map(t => `
        <tr>
            <td class="fw-bold">${escaparHtml(t.ciudad)}</td>
            <td>${escaparHtml(t.nombre)}<div class="text-muted" style="font-size:0.72rem;">${escaparHtml(t.direccion || '')}</div></td>
            <td><span class="badge ${t.activo ? 'bg-success' : 'bg-secondary'}">${t.activo ? 'Activo' : 'Inactivo'}</span></td>
            <td class="text-center">
                <button type="button" class="btn btn-outline-primary btn-sm me-1" title="Editar terminal" data-editar-term="${t.idTerminal}">
                    <i class="bi bi-pencil-square"></i>
                </button>
                <button type="button" class="btn btn-sm ${t.activo ? 'btn-outline-danger' : 'btn-outline-success'}"
                        data-toggle-terminal="${t.idTerminal}" data-activo="${t.activo}">
                    ${t.activo ? 'Baja' : 'Activar'}
                </button>
            </td>
        </tr>`).join('');

    document.querySelectorAll('[data-editar-term]').forEach(btn => {
        btn.addEventListener('click', () => {
            const t = terminalesAdminCache.find(x => String(x.idTerminal) === btn.dataset.editarTerm);
            if (!t) return;
            document.getElementById('termIdEditar').value = t.idTerminal;
            document.getElementById('termCiudad').value = t.ciudad || '';
            document.getElementById('termNombre').value = t.nombre || '';
            document.getElementById('termDireccion').value = t.direccion || '';
            document.getElementById('tituloFormTerminal').textContent = `Editando Terminal #${t.idTerminal}`;
            document.getElementById('btnCancelarEdicionTerminal').classList.remove('d-none');
        });
    });

    document.querySelectorAll('[data-toggle-terminal]').forEach(btn => {
        btn.addEventListener('click', async () => {
            const estaActivo = btn.dataset.activo === 'true';
            const motivo = estaActivo ? prompt('Motivo obligatorio de auditoría para desactivar este terminal:') : 'Reactivación operativa';
            if (estaActivo && (!motivo || !motivo.trim())) return;
            await apiPatch(`/admin/terminales/${btn.dataset.toggleTerminal}/estado`, { activo: !estaActivo, motivo });
            await recargarTodoAdmin();
        });
    });

    const optsTerm = terminales.filter(t => t.activo).map(t =>
        `<option value="${t.idTerminal}">${escaparHtml(t.ciudad)} — ${escaparHtml(t.nombre)}</option>`).join('');
    document.getElementById('rutaOrigen').innerHTML = optsTerm;
    document.getElementById('rutaDestino').innerHTML = optsTerm;

    // 2. Rutas (Editar + Baja auditada)
    document.getElementById('tablaAdminRutas').innerHTML = rutas.map(r => `
        <tr class="${r.activo ? '' : 'table-secondary text-muted'}">
            <td>#${r.idRuta}</td>
            <td class="fw-semibold">${escaparHtml(r.origen?.ciudad)} → ${escaparHtml(r.destino?.ciudad)}</td>
            <td class="text-end fw-bold">${moneda(r.precioBase)}</td>
            <td class="text-center">${r.horasEstimadas}h</td>
            <td class="text-center">
                <button type="button" class="btn btn-outline-primary btn-sm me-1" title="Editar ruta" data-editar-ruta="${r.idRuta}">
                    <i class="bi bi-pencil-square"></i>
                </button>
                <button type="button" class="btn btn-sm ${r.activo ? 'btn-outline-danger' : 'btn-outline-success'}"
                        data-toggle-ruta="${r.idRuta}" data-activo="${r.activo}">
                    ${r.activo ? 'Baja' : 'Activar'}
                </button>
            </td>
        </tr>`).join('');

    document.querySelectorAll('[data-editar-ruta]').forEach(btn => {
        btn.addEventListener('click', () => {
            const r = rutasAdminCache.find(x => String(x.idRuta) === btn.dataset.editarRuta);
            if (!r) return;
            document.getElementById('rutaIdEditar').value = r.idRuta;
            if (r.origen) document.getElementById('rutaOrigen').value = r.origen.idTerminal;
            if (r.destino) document.getElementById('rutaDestino').value = r.destino.idTerminal;
            document.getElementById('rutaPrecio').value = r.precioBase;
            document.getElementById('rutaHoras').value = r.horasEstimadas;
            document.getElementById('tituloFormRuta').textContent = `Editando Ruta #${r.idRuta}`;
            document.getElementById('btnCancelarEdicionRuta').classList.remove('d-none');
        });
    });

    document.querySelectorAll('[data-toggle-ruta]').forEach(btn => {
        btn.addEventListener('click', async () => {
            const estaActiva = btn.dataset.activo === 'true';
            const motivo = estaActiva ? prompt('Motivo obligatorio de auditoría para suspender esta ruta:') : 'Reactivación de ruta';
            if (estaActiva && (!motivo || !motivo.trim())) return;
            await apiPatch(`/admin/rutas/${btn.dataset.toggleRuta}/estado`, { activo: !estaActiva, motivo });
            await recargarTodoAdmin();
        });
    });

    document.getElementById('viajeRuta').innerHTML = rutas.filter(r => r.activo).map(r =>
        `<option value="${r.idRuta}" data-precio="${r.precioBase}">${escaparHtml(r.origen?.ciudad)} → ${escaparHtml(r.destino?.ciudad)} (Base ${moneda(r.precioBase)})</option>`
    ).join('');

    // 3. Buses (Editar + Estado auditado)
    document.getElementById('tablaAdminBuses').innerHTML = buses.map(b => `
        <tr>
            <td class="fw-bold font-monospace">${escaparHtml(b.placa)}</td>
            <td>${escaparHtml(b.marca)} ${escaparHtml(b.modelo)} <small class="text-muted">(${b.numeroInterno || 'S/C'})</small></td>
            <td><span class="badge ${b.estado === 'Activo' ? 'bg-success' : 'bg-warning text-dark'}">${escaparHtml(b.estado)}</span></td>
            <td class="text-center">
                <button type="button" class="btn btn-outline-primary btn-sm me-1" title="Editar unidad" data-editar-bus="${b.idBus}">
                    <i class="bi bi-pencil-square"></i>
                </button>
                <button type="button" class="btn btn-outline-dark btn-sm" data-toggle-bus="${b.idBus}">
                    ${b.estado === 'Activo' ? 'Mantenimiento' : 'Activar'}
                </button>
            </td>
        </tr>`).join('');

    document.querySelectorAll('[data-editar-bus]').forEach(btn => {
        btn.addEventListener('click', () => {
            const b = busesAdminCache.find(x => String(x.idBus) === btn.dataset.editarBus);
            if (!b) return;
            document.getElementById('busIdEditar').value = b.idBus;
            document.getElementById('busPlaca').value = b.placa || '';
            document.getElementById('busInterno').value = b.numeroInterno || '';
            document.getElementById('busMarca').value = b.marca || '';
            document.getElementById('busModelo').value = b.modelo || '';
            document.getElementById('tituloFormBus').textContent = `Editando Bus ${b.placa}`;
            document.getElementById('btnCancelarEdicionBus').classList.remove('d-none');
        });
    });

    document.querySelectorAll('[data-toggle-bus]').forEach(btn => {
        btn.addEventListener('click', async () => {
            const b = busesAdminCache.find(x => String(x.idBus) === btn.dataset.toggleBus);
            if (!b) return;
            const nuevoEstado = b.estado === 'Activo' ? 'Mantenimiento' : 'Activo';
            const motivo = nuevoEstado !== 'Activo'
                ? prompt(`Motivo de auditoría para retirar el bus ${b.placa} a ${nuevoEstado}:`)
                : 'Unidad aprobada tras revisión técnica';
            if (nuevoEstado !== 'Activo' && (!motivo || !motivo.trim())) return;
            await apiPatch(`/admin/buses/${b.idBus}/estado`, { estado: nuevoEstado, motivo });
            await recargarTodoAdmin();
        });
    });

    document.getElementById('viajeBus').innerHTML = buses
        .filter(b => b.estado === 'Activo')
        .map(b => `<option value="${b.idBus}">${escaparHtml(b.placa)} · ${escaparHtml(b.modelo)}</option>`)
        .join('');

    // 4. Empleados (Editar + Baja auditada)
    document.getElementById('tablaAdminEmpleados').innerHTML = empleados.map(e => `
        <tr class="${e.activo ? '' : 'table-secondary text-muted'}">
            <td class="font-monospace">${escaparHtml(e.dniEmpleado)}</td>
            <td class="fw-semibold">${escaparHtml(e.nombre)} ${escaparHtml(e.apellido)}</td>
            <td><span class="badge bg-light text-dark border">${escaparHtml(e.cargo)}</span> <small>${escaparHtml(e.licencia || '')}</small></td>
            <td class="text-end fw-bold">${moneda(e.sueldo)}</td>
            <td class="text-center">
                <button type="button" class="btn btn-outline-primary btn-sm me-1" title="Editar empleado" data-editar-emp="${e.idEmpleado}">
                    <i class="bi bi-pencil-square"></i>
                </button>
                <button type="button" class="btn btn-sm ${e.activo ? 'btn-outline-danger' : 'btn-outline-success'}"
                        data-toggle-emp="${e.idEmpleado}" data-activo="${e.activo}">
                    ${e.activo ? 'Baja' : 'Activar'}
                </button>
            </td>
        </tr>`).join('');

    document.querySelectorAll('[data-editar-emp]').forEach(btn => {
        btn.addEventListener('click', () => {
            const e = empleadosAdminCache.find(x => String(x.idEmpleado) === btn.dataset.editarEmp);
            if (!e) return;
            document.getElementById('empIdEditar').value = e.idEmpleado;
            document.getElementById('empDni').value = e.dniEmpleado || '';
            document.getElementById('empNombre').value = e.nombre || '';
            document.getElementById('empApellido').value = e.apellido || '';
            document.getElementById('empCargo').value = e.cargo || 'Conductor';
            document.getElementById('empLicencia').value = e.licencia || '';
            document.getElementById('empSueldo').value = e.sueldo || 0;
            document.getElementById('tituloFormEmpleado').textContent = `Editando Personal #${e.idEmpleado}`;
            document.getElementById('btnCancelarEdicionEmpleado').classList.remove('d-none');
        });
    });

    document.querySelectorAll('[data-toggle-emp]').forEach(btn => {
        btn.addEventListener('click', async () => {
            const estaActivo = btn.dataset.activo === 'true';
            const motivo = estaActivo ? prompt('Motivo de auditoría para dar de baja a este empleado:') : 'Reincorporación';
            if (estaActivo && (!motivo || !motivo.trim())) return;
            await apiPatch(`/admin/empleados/${btn.dataset.toggleEmp}/estado`, { activo: !estaActivo, motivo });
            await recargarTodoAdmin();
        });
    });

    const conductoresOpts = '<option value="">Sin asignar</option>' + empleados
        .filter(e => e.cargo.toLowerCase() === 'conductor' && e.activo)
        .map(e => `<option value="${e.idEmpleado}">${escaparHtml(e.nombre)} ${escaparHtml(e.apellido)}</option>`).join('');

    const copilotosOpts = '<option value="">Sin asignar</option>' + empleados
        .filter(e => e.cargo.toLowerCase() === 'copiloto' && e.activo)
        .map(e => `<option value="${e.idEmpleado}">${escaparHtml(e.nombre)} ${escaparHtml(e.apellido)}</option>`).join('');

    document.getElementById('viajeConductor').innerHTML = conductoresOpts;
    document.getElementById('viajeCopiloto').innerHTML = copilotosOpts;

    // 5. Viajes
    document.getElementById('tablaAdminViajes').innerHTML = viajes.map(v => `
        <tr>
            <td>#${v.idViaje}</td>
            <td class="fw-semibold">${escaparHtml(v.ruta?.origen?.ciudad)} → ${escaparHtml(v.ruta?.destino?.ciudad)}</td>
            <td>${escaparHtml((v.fechaHoraSalida || '').replace('T', ' ').slice(0, 16))}</td>
            <td class="small">${escaparHtml(v.bus?.placa || 'S/B')} · ${escaparHtml(v.conductor ? v.conductor.nombre + ' ' + v.conductor.apellido : 'Sin chofer')}</td>
            <td class="text-end fw-bold">${moneda(v.precio)}</td>
            <td class="text-center">${v.asientosDisponibles}</td>
            <td class="text-center">${badgeEstadoViaje(v.estado)}</td>
            <td class="text-center">
                <button type="button" class="btn btn-outline-primary btn-sm me-1" title="Editar" data-editar-viaje="${v.idViaje}">
                    <i class="bi bi-pencil-square"></i>
                </button>
                ${v.estado !== 'CANCELADO' ? `
                    <button type="button" class="btn btn-outline-danger btn-sm" title="Cancelar salida (Auditado)" data-cancelar-viaje="${v.idViaje}">
                        <i class="bi bi-x-octagon"></i>
                    </button>` : ''}
            </td>
        </tr>`).join('');

    document.querySelectorAll('[data-editar-viaje]').forEach(btn => {
        btn.addEventListener('click', () => cargarViajeEnFormulario(Number(btn.dataset.editarViaje)));
    });

    document.querySelectorAll('[data-cancelar-viaje]').forEach(btn => {
        btn.addEventListener('click', async () => {
            const motivo = prompt(`Motivo OBLIGATORIO de auditoría para cancelar el Viaje #${btn.dataset.cancelarViaje}:`);
            if (!motivo || !motivo.trim()) return;
            await apiPost(`/admin/viajes/${btn.dataset.cancelarViaje}/cancelar`, { motivo: motivo.trim() });
            await recargarTodoAdmin();
        });
    });
}

function cargarViajeEnFormulario(idViaje) {
    const v = viajesAdminCache.find(x => x.idViaje === idViaje);
    if (!v) return;
    document.getElementById('tituloFormViaje').textContent = `Editando Viaje #${v.idViaje}`;
    document.getElementById('viajeIdEditar').value = v.idViaje;
    if (v.ruta) document.getElementById('viajeRuta').value = v.ruta.idRuta;
    if (v.bus) document.getElementById('viajeBus').value = v.bus.idBus;
    document.getElementById('viajeConductor').value = v.conductor?.idEmpleado || '';
    document.getElementById('viajeCopiloto').value = v.copiloto?.idEmpleado || '';
    document.getElementById('viajeFechaHora').value = (v.fechaHoraSalida || '').slice(0, 16);
    document.getElementById('viajePrecio').value = v.precio;
    document.getElementById('viajeEstado').value = v.estado || 'PROGRAMADO';
    document.getElementById('viajeServicio').value = v.servicio || 'Doble Piso VIP';
}

// ==================== 6. USUARIOS, ROLES Y CUPONES (CRUD COMPLETO) ====================

async function cargarUsuariosYCupones() {
    const rolFiltro = document.getElementById('filtroRolUsuarios')?.value || '';
    const [usuarios, cupones] = await Promise.all([
        apiGet(`/admin/usuarios${rolFiltro ? `?rol=${encodeURIComponent(rolFiltro)}` : ''}`),
        apiGet('/admin/cupones')
    ]);
    usuariosAdminCache = usuarios;
    cuponesAdminCache = cupones;

    document.getElementById('tablaAdminUsuarios').innerHTML = usuarios.map(u => `
        <tr>
            <td>
                <div class="fw-bold">${escaparHtml(u.nombre)} ${escaparHtml(u.apellido)}</div>
                <small class="text-muted">ID #${u.idUsuario} · Tel: ${escaparHtml(u.telefono || '-')}</small>
            </td>
            <td>
                <div>${escaparHtml(u.correo)}</div>
                <small class="text-muted">${escaparHtml(u.tipoDocumento)}: ${escaparHtml(u.numeroDocumento)}</small>
            </td>
            <td class="text-center">
                <select class="form-select form-select-sm fw-bold" data-cambiar-rol-usr="${u.idUsuario}">
                    ${['ADMIN', 'VENDEDOR', 'EMBARQUE', 'CLIENTE'].map(r =>
                        `<option value="${r}" ${u.rol === r ? 'selected' : ''}>${r}</option>`
                    ).join('')}
                </select>
            </td>
            <td class="text-center">
                <span class="badge ${u.activo ? 'bg-success' : 'bg-danger'}">${u.activo ? 'Activo' : 'Bloqueado'}</span>
            </td>
            <td class="text-center">
                <button type="button" class="btn btn-sm btn-outline-primary me-1" title="Editar nombre/teléfono" data-editar-usr="${u.idUsuario}">
                    <i class="bi bi-pencil-square"></i>
                </button>
                <button type="button" class="btn btn-sm ${u.activo ? 'btn-outline-danger' : 'btn-outline-success'} me-1" data-toggle-usr="${u.idUsuario}">
                    ${u.activo ? 'Desactivar' : 'Reactivar'}
                </button>
                <button type="button" class="btn btn-sm btn-outline-secondary" title="Resetear clave" data-reset-pass-usr="${u.idUsuario}">
                    <i class="bi bi-key"></i>
                </button>
            </td>
        </tr>`).join('');

    document.querySelectorAll('[data-editar-usr]').forEach(btn => {
        btn.addEventListener('click', async () => {
            const u = usuariosAdminCache.find(x => String(x.idUsuario) === btn.dataset.editarUsr);
            if (!u) return;
            const nombre = prompt('Editar nombre(s):', u.nombre);
            if (nombre === null) return;
            const apellido = prompt('Editar apellido(s):', u.apellido);
            if (apellido === null) return;
            const telefono = prompt('Editar teléfono:', u.telefono || '');
            if (telefono === null) return;
            try {
                await apiPut(`/admin/usuarios/${u.idUsuario}`, { nombre, apellido, telefono, motivo: 'Actualización administrativa de ficha' });
                await recargarTodoAdmin();
            } catch (err) {
                alert(err.message);
            }
        });
    });

    document.querySelectorAll('[data-cambiar-rol-usr]').forEach(sel => {
        sel.addEventListener('change', async () => {
            const motivo = prompt(`Motivo de auditoría para cambiar el cargo de este usuario a ${sel.value}:`) || 'Reasignación de cargo';
            try {
                await apiPut(`/admin/usuarios/${sel.dataset.cambiarRolUsr}`, { rol: sel.value, motivo });
                await recargarTodoAdmin();
            } catch (err) {
                alert(err.message);
                await cargarUsuariosYCupones();
            }
        });
    });

    document.querySelectorAll('[data-toggle-usr]').forEach(btn => {
        btn.addEventListener('click', async () => {
            const u = usuariosAdminCache.find(x => String(x.idUsuario) === btn.dataset.toggleUsr);
            if (!u) return;
            const motivo = u.activo
                ? prompt(`Motivo OBLIGATORIO de auditoría para bloquear a ${u.correo}:`)
                : 'Reactivación de cuenta autorizada';
            if (u.activo && (!motivo || !motivo.trim())) return;
            try {
                await apiPut(`/admin/usuarios/${u.idUsuario}`, { activo: !u.activo, motivo });
                await recargarTodoAdmin();
            } catch (err) {
                alert(err.message);
            }
        });
    });

    document.querySelectorAll('[data-reset-pass-usr]').forEach(btn => {
        btn.addEventListener('click', async () => {
            const nueva = prompt('Ingresa la nueva contraseña temporal (mín. 6 caracteres):');
            if (!nueva) return;
            try {
                await apiPut(`/admin/usuarios/${btn.dataset.resetPassUsr}`, {
                    nuevaContrasena: nueva,
                    motivo: 'Restablecimiento solicitado por administración'
                });
                alert('Contraseña actualizada, sesiones previas revocadas y evento registrado en auditoría.');
                await cargarAuditoria();
            } catch (err) {
                alert(err.message);
            }
        });
    });

    document.getElementById('listaAdminCupones').innerHTML = cupones.map(c => `
        <div class="d-flex justify-content-between align-items-center border-bottom py-2">
            <div>
                <strong class="font-monospace text-primary">${escaparHtml(c.codigo)}</strong> · ${moneda(c.montoDescuento)}
                <div class="text-muted" style="font-size:0.75rem;">Usos: ${c.usosActuales}/${c.usosMaximos} · ${escaparHtml(c.descripcion || '')}</div>
            </div>
            <div class="d-flex gap-1">
                <button type="button" class="btn btn-sm btn-outline-primary" title="Editar cupón" data-editar-cupon="${c.idCupon}">
                    <i class="bi bi-pencil-square"></i>
                </button>
                <button type="button" class="btn btn-sm ${c.activo ? 'btn-outline-danger' : 'btn-outline-success'}"
                        data-toggle-cupon="${c.idCupon}" data-activo="${c.activo}">
                    ${c.activo ? 'Baja' : 'Activar'}
                </button>
            </div>
        </div>`).join('');

    document.querySelectorAll('[data-editar-cupon]').forEach(btn => {
        btn.addEventListener('click', () => {
            const c = cuponesAdminCache.find(x => String(x.idCupon) === btn.dataset.editarCupon);
            if (!c) return;
            document.getElementById('cupIdEditar').value = c.idCupon;
            document.getElementById('cupCodigo').value = c.codigo || '';
            document.getElementById('cupMonto').value = c.montoDescuento || 10;
            document.getElementById('cupDesc').value = c.descripcion || '';
            document.getElementById('tituloFormCupon').textContent = `Editando ${c.codigo}`;
            document.getElementById('btnCancelarEdicionCupon').classList.remove('d-none');
        });
    });

    document.querySelectorAll('[data-toggle-cupon]').forEach(btn => {
        btn.addEventListener('click', async () => {
            const estaActivo = btn.dataset.activo === 'true';
            const motivo = estaActivo ? prompt('Motivo de auditoría para desactivar este cupón:') : 'Reactivación promocional';
            if (estaActivo && (!motivo || !motivo.trim())) return;
            await apiPatch(`/admin/cupones/${btn.dataset.toggleCupon}/estado`, { activo: !estaActivo, motivo });
            await recargarTodoAdmin();
        });
    });
}

// ==================== 7. RECLAMOS Y CONSULTAS DE PASAJEROS (THYMELEAF) ====================

async function cargarReclamosAdmin() {
    const tbody = document.getElementById('tablaAdminReclamos');
    if (!tbody) return;
    try {
        reclamosAdminCache = await apiGet('/admin/reclamos');
        const pendientes = reclamosAdminCache.filter(r => r.estado === 'PENDIENTE').length;
        const badge = document.getElementById('badgeReclamosSidebar');
        if (badge) {
            badge.textContent = pendientes;
            badge.classList.toggle('d-none', pendientes === 0);
        }

        if (!reclamosAdminCache.length) {
            tbody.innerHTML = '<tr><td colspan="5" class="text-center text-muted py-4">No hay solicitudes ni reclamos registrados aún.</td></tr>';
            return;
        }

        tbody.innerHTML = reclamosAdminCache.map(r => `
            <tr class="${r.estado === 'PENDIENTE' ? 'table-warning bg-opacity-25' : ''}">
                <td>
                    <div class="fw-bold font-monospace text-primary">${escaparHtml(r.numeroTicket)}</div>
                    <small class="text-muted">${escaparHtml((r.fechaRegistro || '').replace('T', ' ').slice(0, 16))}</small>
                </td>
                <td>
                    <div class="fw-semibold">${escaparHtml(r.nombreCompleto)}</div>
                    <small class="text-muted">Doc: ${escaparHtml(r.documento)} · ${escaparHtml(r.correo)}</small>
                </td>
                <td>
                    <span class="badge bg-dark mb-1">${escaparHtml(r.tipoIncidencia)}</span>
                    ${r.codigoReserva ? `<span class="badge bg-info text-dark mb-1">${escaparHtml(r.codigoReserva)}</span>` : ''}
                    <div class="small">${escaparHtml(r.detalle)}</div>
                </td>
                <td class="small">
                    ${r.respuestaAdmin
                        ? `<div class="text-success fw-semibold">${escaparHtml(r.respuestaAdmin)}</div><small class="text-muted">Por: ${escaparHtml(r.atendidoPor || '-')}</small>`
                        : '<span class="text-muted fst-italic">Pendiente de respuesta</span>'}
                </td>
                <td class="text-center">
                    <span class="badge ${r.estado === 'ATENDIDO' ? 'bg-success' : 'bg-warning text-dark'} mb-1 d-inline-block">${escaparHtml(r.estado)}</span><br>
                    <button type="button" class="btn btn-sm btn-outline-primary rounded-pill px-3" data-responder-reclamo="${r.idReclamo}">
                        ${r.estado === 'ATENDIDO' ? 'Actualizar respuesta' : 'Responder'}
                    </button>
                </td>
            </tr>`).join('');

        tbody.querySelectorAll('[data-responder-reclamo]').forEach(btn => {
            btn.addEventListener('click', async () => {
                const r = reclamosAdminCache.find(x => String(x.idReclamo) === btn.dataset.responderReclamo);
                const resp = prompt(`Respuesta oficial para ${r?.numeroTicket || ''}:`, r?.respuestaAdmin || '');
                if (!resp || !resp.trim()) return;
                await apiPatch(`/admin/reclamos/${btn.dataset.responderReclamo}/responder`, { respuesta: resp.trim() });
                await recargarTodoAdmin();
            });
        });
    } catch (err) {
        tbody.innerHTML = `<tr><td colspan="5" class="text-center text-danger py-4">${escaparHtml(err.message)}</td></tr>`;
    }
}

// ==================== 8. BITÁCORA INMUTABLE DE AUDITORÍA ====================

async function cargarAuditoria() {
    const modulo = document.getElementById('filtroModuloAuditoria')?.value || '';
    const tbody = document.getElementById('tablaBitacoraAuditoria');
    if (!tbody) return;

    try {
        auditoriaCache = await apiGet(`/admin/auditoria${modulo ? `?modulo=${encodeURIComponent(modulo)}` : ''}`);
        if (!auditoriaCache.length) {
            tbody.innerHTML = '<tr><td colspan="5" class="text-center text-muted py-4">No hay eventos de auditoría para este filtro.</td></tr>';
            return;
        }

        tbody.innerHTML = auditoriaCache.map(a => {
            const badgeColor =
                a.accion.includes('ANULAR') || a.accion.includes('CANCELAR') || a.accion.includes('BAJA') || a.accion.includes('DESACTIVAR')
                    ? 'bg-danger'
                    : a.accion.includes('SOLICITAR') || a.accion.includes('ROL') || a.accion.includes('ESTADO') || a.accion.includes('RESET') || a.accion.includes('EDITAR')
                        ? 'bg-warning text-dark'
                        : 'bg-success';

            return `
                <tr>
                    <td class="font-monospace small">${escaparHtml(a.fechaHora)}</td>
                    <td>
                        <div class="fw-bold">${escaparHtml(a.actorNombre)}</div>
                        <span class="badge bg-dark text-warning">${escaparHtml(a.actorRol)}</span>
                    </td>
                    <td class="text-center">
                        <div class="badge bg-secondary mb-1">${escaparHtml(a.modulo)}</div><br>
                        <span class="badge ${badgeColor}">${escaparHtml(a.accion)}</span>
                    </td>
                    <td>
                        <div class="small fw-bold text-primary">${escaparHtml(a.entidad)} #${escaparHtml(a.idEntidad)}</div>
                        <div class="small text-dark">${escaparHtml(a.descripcion)}</div>
                    </td>
                    <td class="small text-muted">${a.motivo ? `<i class="bi bi-chat-left-quote text-warning"></i> ${escaparHtml(a.motivo)}` : '—'}</td>
                </tr>`;
        }).join('');
    } catch (err) {
        tbody.innerHTML = `<tr><td colspan="5" class="text-center text-danger py-4">${escaparHtml(err.message)}</td></tr>`;
    }
}

// ==================== LISTENERS DE FORMULARIOS (CREAR + ACTUALIZAR PUT) ====================

function configurarFormulariosAdmin() {
    document.getElementById('btnRefrescarDashboard')?.addEventListener('click', recargarTodoAdmin);
    document.getElementById('btnExportarCsv')?.addEventListener('click', exportarVentasCSV);
    document.getElementById('btnExportarAuditoriaCsv')?.addEventListener('click', exportarAuditoriaCSV);
    document.getElementById('btnRefrescarAuditoria')?.addEventListener('click', cargarAuditoria);
    document.getElementById('filtroModuloAuditoria')?.addEventListener('change', cargarAuditoria);
    document.getElementById('filtroEstadoVentasAdmin')?.addEventListener('change', cargarVentasAdmin);
    document.getElementById('filtroCanalVentasAdmin')?.addEventListener('change', cargarVentasAdmin);
    document.getElementById('filtroRolUsuarios')?.addEventListener('change', cargarUsuariosYCupones);

    document.getElementById('viajeRuta')?.addEventListener('change', (e) => {
        const opt = e.target.selectedOptions[0];
        if (opt?.dataset.precio && !document.getElementById('viajeIdEditar').value) {
            document.getElementById('viajePrecio').value = opt.dataset.precio;
        }
    });

    // Reset botones de edición
    document.getElementById('btnLimpiarViaje')?.addEventListener('click', () => {
        document.getElementById('formAdminViaje').reset();
        document.getElementById('viajeIdEditar').value = '';
        document.getElementById('tituloFormViaje').textContent = 'Programar Nueva Salida';
    });

    document.getElementById('btnCancelarEdicionTerminal')?.addEventListener('click', () => {
        document.getElementById('formAdminTerminal').reset();
        document.getElementById('termIdEditar').value = '';
        document.getElementById('tituloFormTerminal').textContent = 'Nuevo Terminal Terrestre';
        document.getElementById('btnCancelarEdicionTerminal').classList.add('d-none');
    });

    document.getElementById('btnCancelarEdicionRuta')?.addEventListener('click', () => {
        document.getElementById('formAdminRuta').reset();
        document.getElementById('rutaIdEditar').value = '';
        document.getElementById('tituloFormRuta').textContent = 'Configurar Ruta Comercial';
        document.getElementById('btnCancelarEdicionRuta').classList.add('d-none');
    });

    document.getElementById('btnCancelarEdicionBus')?.addEventListener('click', () => {
        document.getElementById('formAdminBus').reset();
        document.getElementById('busIdEditar').value = '';
        document.getElementById('tituloFormBus').innerHTML = '<i class="bi bi-bus-front text-primary"></i> Unidades de Transporte';
        document.getElementById('btnCancelarEdicionBus').classList.add('d-none');
    });

    document.getElementById('btnCancelarEdicionEmpleado')?.addEventListener('click', () => {
        document.getElementById('formAdminEmpleado').reset();
        document.getElementById('empIdEditar').value = '';
        document.getElementById('tituloFormEmpleado').innerHTML = '<i class="bi bi-person-vcard text-success"></i> Conductores y Copilotos';
        document.getElementById('btnCancelarEdicionEmpleado').classList.add('d-none');
    });

    document.getElementById('btnCancelarEdicionCupon')?.addEventListener('click', () => {
        document.getElementById('formAdminCupon').reset();
        document.getElementById('cupIdEditar').value = '';
        document.getElementById('tituloFormCupon').innerHTML = '<i class="bi bi-ticket-detailed text-warning"></i> Cupones';
        document.getElementById('btnCancelarEdicionCupon').classList.add('d-none');
    });

    // Submit Viaje (POST o PUT)
    document.getElementById('formAdminViaje')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const idEditar = document.getElementById('viajeIdEditar').value;
        const payload = {
            idRuta: Number(document.getElementById('viajeRuta').value),
            idBus: Number(document.getElementById('viajeBus').value) || null,
            idConductor: Number(document.getElementById('viajeConductor').value) || null,
            idCopiloto: Number(document.getElementById('viajeCopiloto').value) || null,
            fechaHoraSalida: document.getElementById('viajeFechaHora').value,
            precio: Number(document.getElementById('viajePrecio').value),
            servicio: document.getElementById('viajeServicio').value.trim(),
            estado: document.getElementById('viajeEstado').value
        };
        try {
            if (idEditar) await apiPut(`/admin/viajes/${idEditar}`, payload);
            else await apiPost('/admin/viajes', payload);
            document.getElementById('btnLimpiarViaje').click();
            await recargarTodoAdmin();
        } catch (err) { alert(err.message); }
    });

    // Submit Terminal (POST o PUT)
    document.getElementById('formAdminTerminal')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const idEditar = document.getElementById('termIdEditar').value;
        const payload = {
            ciudad: document.getElementById('termCiudad').value.trim(),
            nombre: document.getElementById('termNombre').value.trim(),
            direccion: document.getElementById('termDireccion').value.trim(),
            activo: true
        };
        try {
            if (idEditar) await apiPut(`/admin/terminales/${idEditar}`, payload);
            else await apiPost('/admin/terminales', payload);
            document.getElementById('btnCancelarEdicionTerminal').click();
            await recargarTodoAdmin();
        } catch (err) { alert(err.message); }
    });

    // Submit Ruta (POST o PUT)
    document.getElementById('formAdminRuta')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const idEditar = document.getElementById('rutaIdEditar').value;
        const payload = {
            idTerminalOrigen: Number(document.getElementById('rutaOrigen').value),
            idTerminalDestino: Number(document.getElementById('rutaDestino').value),
            precioBase: Number(document.getElementById('rutaPrecio').value),
            horasEstimadas: Number(document.getElementById('rutaHoras').value),
            activo: true
        };
        try {
            if (idEditar) await apiPut(`/admin/rutas/${idEditar}`, payload);
            else await apiPost('/admin/rutas', payload);
            document.getElementById('btnCancelarEdicionRuta').click();
            await recargarTodoAdmin();
        } catch (err) { alert(err.message); }
    });

    // Submit Bus (POST o PUT)
    document.getElementById('formAdminBus')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const idEditar = document.getElementById('busIdEditar').value;
        const busPrevio = busesAdminCache.find(x => String(x.idBus) === idEditar);
        const payload = {
            placa: document.getElementById('busPlaca').value.trim(),
            numeroInterno: document.getElementById('busInterno').value.trim(),
            marca: document.getElementById('busMarca').value.trim(),
            modelo: document.getElementById('busModelo').value.trim(),
            pisos: 2,
            capacidadAsientos: 64,
            estado: busPrevio ? busPrevio.estado : 'Activo'
        };
        try {
            if (idEditar) await apiPut(`/admin/buses/${idEditar}`, payload);
            else await apiPost('/admin/buses', payload);
            document.getElementById('btnCancelarEdicionBus').click();
            await recargarTodoAdmin();
        } catch (err) { alert(err.message); }
    });

    // Submit Empleado (POST o PUT)
    document.getElementById('formAdminEmpleado')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const idEditar = document.getElementById('empIdEditar').value;
        const empPrevio = empleadosAdminCache.find(x => String(x.idEmpleado) === idEditar);
        const payload = {
            dniEmpleado: document.getElementById('empDni').value.trim(),
            nombre: document.getElementById('empNombre').value.trim(),
            apellido: document.getElementById('empApellido').value.trim(),
            cargo: document.getElementById('empCargo').value,
            licencia: document.getElementById('empLicencia').value.trim(),
            sueldo: Number(document.getElementById('empSueldo').value),
            activo: empPrevio ? empPrevio.activo : true
        };
        try {
            if (idEditar) await apiPut(`/admin/empleados/${idEditar}`, payload);
            else await apiPost('/admin/empleados', payload);
            document.getElementById('btnCancelarEdicionEmpleado').click();
            await recargarTodoAdmin();
        } catch (err) { alert(err.message); }
    });

    // Submit Usuario (POST)
    document.getElementById('formAdminUsuario')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        try {
            await apiPost('/admin/usuarios', {
                nombre: document.getElementById('usrNombre').value.trim(),
                apellido: document.getElementById('usrApellido').value.trim(),
                tipoDocumento: 'DNI',
                numeroDocumento: document.getElementById('usrDoc').value.trim(),
                telefono: document.getElementById('usrTel').value.trim(),
                correo: document.getElementById('usrCorreo').value.trim(),
                rol: document.getElementById('usrRol').value,
                contrasena: document.getElementById('usrPass').value
            });
            e.target.reset();
            await recargarTodoAdmin();
        } catch (err) { alert(err.message); }
    });

    // Submit Cupón (POST o PUT)
    document.getElementById('formAdminCupon')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const idEditar = document.getElementById('cupIdEditar').value;
        const payload = {
            codigo: document.getElementById('cupCodigo').value.trim(),
            montoDescuento: Number(document.getElementById('cupMonto').value),
            descripcion: document.getElementById('cupDesc').value.trim(),
            usosMaximos: 100,
            activo: true
        };
        try {
            if (idEditar) await apiPut(`/admin/cupones/${idEditar}`, payload);
            else await apiPost('/admin/cupones', payload);
            document.getElementById('btnCancelarEdicionCupon').click();
            await recargarTodoAdmin();
        } catch (err) { alert(err.message); }
    });
}
