package pe.transporte;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import pe.transporte.model.*;
import pe.transporte.repository.*;

import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.stream.Collectors;

import static org.junit.jupiter.api.Assertions.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

/**
 * Prueba de integración integral E2E contra PostgreSQL real (bd_terminal),
 * verificando los 14 puntos técnicos del Checklist UTP y dejando registros "(Nuevo)" / "(Prueba)"
 * persistidos en la base de datos para revisión directa.
 */
@SpringBootTest
@AutoConfigureMockMvc
class FlujoIntegralBdTest {

    @Autowired
    private MockMvc mockMvc;

    @Autowired
    private ObjectMapper objectMapper;

    @Autowired
    private UsuarioRepository usuarioRepository;

    @Autowired
    private TerminalRepository terminalRepository;

    @Autowired
    private BusRepository busRepository;

    @Autowired
    private EmpleadoRepository empleadoRepository;

    @Autowired
    private CuponRepository cuponRepository;

    @Autowired
    private ViajeRepository viajeRepository;

    @Autowired
    private ReclamoPasajeroRepository reclamoRepository;

    @Autowired
    private AuditoriaLogRepository auditoriaLogRepository;

    @Test
    void flujoCompletoDeTodosLosRolesCrudThymeleafYPersistenciaEnBd() throws Exception {
        // =========================================================================
        // 1. VISTAS THYMELEAF SSR + COMPONENTES BOOTSTRAP + FORMULARIO POST THYMELEAF
        // =========================================================================
        String htmlInicio = mockMvc.perform(get("/"))
                .andExpect(status().isOk())
                .andReturn().getResponse().getContentAsString();
        assertTrue(htmlInicio.contains("carruselFlotaUrbanRide"), "Debe renderizar el Carrusel de Bootstrap");
        assertTrue(htmlInicio.contains("acordeonPoliticasViaje"), "Debe renderizar el Acordeón de Bootstrap");
        assertTrue(htmlInicio.contains("data-bs-toggle=\"popover\""), "Debe incluir Popovers de Bootstrap");

        mockMvc.perform(get("/cartelera"))
                .andExpect(status().isOk());

        // Envío real de formulario POST Thymeleaf (th:object / th:field) -> guarda en PostgreSQL
        if (reclamoRepository.findAll().stream().noneMatch(r -> r.getNombreCompleto().contains("(Prueba)"))) {
            mockMvc.perform(post("/reclamos/registrar")
                            .contentType(MediaType.APPLICATION_FORM_URLENCODED)
                            .param("nombreCompleto", "Valeria Campos (Prueba)")
                            .param("documento", "75884411")
                            .param("correo", "valeria.prueba@urbanride.pe")
                            .param("telefono", "988777666")
                            .param("codigoReserva", "UR-DEMO01")
                            .param("tipoIncidencia", "CONSULTA")
                            .param("detalle", "Consulta sobre equipaje especial registrada desde formulario Thymeleaf (Nuevo)."))
                    .andExpect(status().is3xxRedirection());
        }
        ReclamoPasajero reclamoEnBd = reclamoRepository.findAll().stream()
                .filter(r -> r.getNombreCompleto().contains("(Prueba)"))
                .findFirst()
                .orElseThrow(() -> new AssertionError("El reclamo enviado por Thymeleaf debe existir en PostgreSQL"));

        // =========================================================================
        // 2. REGISTRO PÚBLICO DE CLIENTE "(Nuevo)", LOGIN JWT Y EDICIÓN DE PERFIL
        // =========================================================================
        String correoClienteNuevo = "cliente.nuevo@urbanride.pe";
        if (!usuarioRepository.existsByCorreoIgnoreCase(correoClienteNuevo)) {
            mockMvc.perform(post("/api/auth/registro")
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(objectMapper.writeValueAsString(Map.of(
                                    "nombre", "Piero",
                                    "apellido", "Rojas (Nuevo)",
                                    "tipoDocumento", "DNI",
                                    "numeroDocumento", "76543219",
                                    "correo", correoClienteNuevo,
                                    "telefono", "991234567",
                                    "contrasena", "Prueba123!"
                            ))))
                    .andExpect(status().isCreated())
                    .andExpect(jsonPath("$.rol").value("CLIENTE"))
                    .andExpect(jsonPath("$.token").exists());
        }

        // Credenciales erróneas -> debe rechazar con 401 (Paso 10 del Checklist)
        mockMvc.perform(post("/api/auth/login")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "correo", correoClienteNuevo,
                                "contrasena", "ClaveIncorrecta999"
                        ))))
                .andExpect(status().isUnauthorized());

        String jwtCliente = iniciarSesionYObtenerJwt(correoClienteNuevo, "Prueba123!");
        assertTrue(jwtCliente.startsWith("eyJ"), "El token devuelto debe ser un JWT firmado estándar (RFC 7519)");

        // Actualizar perfil del cliente
        mockMvc.perform(put("/api/auth/perfil")
                        .header("Authorization", "Bearer " + jwtCliente)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "nombre", "Piero",
                                "apellido", "Rojas (Nuevo)",
                                "telefono", "999888111"
                        ))))
                .andExpect(status().isOk());

        // =========================================================================
        // 3. SEGURIDAD Y BLOQUEO DE ESCALACIÓN DE ROLES (SPRING SECURITY + JWT)
        // =========================================================================
        mockMvc.perform(get("/api/admin/dashboard")).andExpect(status().isUnauthorized());
        mockMvc.perform(get("/api/admin/dashboard").header("Authorization", "Bearer " + jwtCliente))
                .andExpect(status().isForbidden());
        mockMvc.perform(get("/api/vendedor/arqueo").header("Authorization", "Bearer " + jwtCliente))
                .andExpect(status().isForbidden());
        mockMvc.perform(get("/api/embarque/viajes").header("Authorization", "Bearer " + jwtCliente))
                .andExpect(status().isForbidden());

        // =========================================================================
        // 4. PANEL ADMIN: ALTA DE VENDEDOR "(Nuevo)" + CRUD COMPLETO (POST + PUT)
        // =========================================================================
        String jwtAdmin = iniciarSesionYObtenerJwt("admin@urbanride.pe", "Admin123!");

        // 4.1 Crear nuevo VENDEDOR desde Admin
        String correoVendedorNuevo = "vendedor.nuevo@urbanride.pe";
        if (!usuarioRepository.existsByCorreoIgnoreCase(correoVendedorNuevo)) {
            mockMvc.perform(post("/api/admin/usuarios")
                            .header("Authorization", "Bearer " + jwtAdmin)
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(objectMapper.writeValueAsString(Map.of(
                                    "nombre", "Marcos",
                                    "apellido", "Quispe (Nuevo)",
                                    "tipoDocumento", "DNI",
                                    "numeroDocumento", "49887766",
                                    "correo", correoVendedorNuevo,
                                    "telefono", "987000111",
                                    "rol", "VENDEDOR",
                                    "contrasena", "Prueba123!"
                            ))))
                    .andExpect(status().isCreated())
                    .andExpect(jsonPath("$.rol").value("VENDEDOR"));
        }

        // 4.2 Crear y Editar (PUT) Terminal "(Prueba)"
        Terminal termPrueba = terminalRepository.findAll().stream()
                .filter(t -> "Chiclayo".equalsIgnoreCase(t.getCiudad()))
                .findFirst().orElse(null);
        if (termPrueba == null) {
            MvcResult resTerm = mockMvc.perform(post("/api/admin/terminales")
                            .header("Authorization", "Bearer " + jwtAdmin)
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(objectMapper.writeValueAsString(Map.of(
                                    "ciudad", "Chiclayo",
                                    "nombre", "Terrapuerto Norte (Nuevo)",
                                    "direccion", "Av. Bolognesi 400",
                                    "activo", true
                            ))))
                    .andExpect(status().isCreated())
                    .andReturn();
            Integer idTerm = objectMapper.readTree(resTerm.getResponse().getContentAsString()).get("idTerminal").asInt();

            // Probar actualización PUT (Checklist Paso 8)
            mockMvc.perform(put("/api/admin/terminales/" + idTerm)
                            .header("Authorization", "Bearer " + jwtAdmin)
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(objectMapper.writeValueAsString(Map.of(
                                    "ciudad", "Chiclayo",
                                    "nombre", "Terrapuerto Norte (Nuevo)",
                                    "direccion", "Av. Bolognesi 850 (Actualizado)",
                                    "activo", true
                            ))))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.direccion").value("Av. Bolognesi 850 (Actualizado)"));
        }

        // 4.3 Crear y Editar (PUT) Bus "(Nuevo)"
        if (!busRepository.existsByPlacaIgnoreCase("P9X-777")) {
            MvcResult resBus = mockMvc.perform(post("/api/admin/buses")
                            .header("Authorization", "Bearer " + jwtAdmin)
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(objectMapper.writeValueAsString(Map.of(
                                    "placa", "P9X-777",
                                    "numeroInterno", "BUS-201",
                                    "marca", "Scania",
                                    "modelo", "Paradiso G8 (Nuevo)",
                                    "pisos", 2,
                                    "capacidadAsientos", 64,
                                    "estado", "Activo"
                            ))))
                    .andExpect(status().isCreated())
                    .andReturn();
            Integer idBus = objectMapper.readTree(resBus.getResponse().getContentAsString()).get("idBus").asInt();

            mockMvc.perform(put("/api/admin/buses/" + idBus)
                            .header("Authorization", "Bearer " + jwtAdmin)
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(objectMapper.writeValueAsString(Map.of(
                                    "placa", "P9X-777",
                                    "numeroInterno", "BUS-201",
                                    "marca", "Scania",
                                    "modelo", "Paradiso G8 VIP (Nuevo)",
                                    "pisos", 2,
                                    "capacidadAsientos", 64,
                                    "estado", "Activo"
                            ))))
                    .andExpect(status().isOk());
        }

        // 4.4 Crear y Editar (PUT) Empleado Conductor "(Nuevo)"
        if (!empleadoRepository.existsByDniEmpleado("43998811")) {
            MvcResult resEmp = mockMvc.perform(post("/api/admin/empleados")
                            .header("Authorization", "Bearer " + jwtAdmin)
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(objectMapper.writeValueAsString(Map.of(
                                    "dniEmpleado", "43998811",
                                    "nombre", "Fernando",
                                    "apellido", "Paredes (Nuevo)",
                                    "cargo", "Conductor",
                                    "licencia", "Q43998811-A3C",
                                    "sueldo", 3900,
                                    "activo", true
                            ))))
                    .andExpect(status().isCreated())
                    .andReturn();
            Integer idEmp = objectMapper.readTree(resEmp.getResponse().getContentAsString()).get("idEmpleado").asInt();

            mockMvc.perform(put("/api/admin/empleados/" + idEmp)
                            .header("Authorization", "Bearer " + jwtAdmin)
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(objectMapper.writeValueAsString(Map.of(
                                    "dniEmpleado", "43998811",
                                    "nombre", "Fernando",
                                    "apellido", "Paredes (Nuevo)",
                                    "cargo", "Conductor",
                                    "licencia", "Q43998811-A3C",
                                    "sueldo", 4100,
                                    "activo", true
                            ))))
                    .andExpect(status().isOk());
        }

        // 4.5 Crear Cupón "(Prueba)"
        if (cuponRepository.findByCodigoIgnoreCase("PRUEBA20").isEmpty()) {
            mockMvc.perform(post("/api/admin/cupones")
                            .header("Authorization", "Bearer " + jwtAdmin)
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(objectMapper.writeValueAsString(Map.of(
                                    "codigo", "PRUEBA20",
                                    "montoDescuento", 20,
                                    "descripcion", "Cupón de Verificación E2E (Nuevo)",
                                    "usosMaximos", 100,
                                    "activo", true
                            ))))
                    .andExpect(status().isCreated());
        }

        // 4.6 Responder desde Admin el Reclamo registrado por Thymeleaf
        if (!"ATENDIDO".equalsIgnoreCase(reclamoEnBd.getEstado())) {
            mockMvc.perform(patch("/api/admin/reclamos/" + reclamoEnBd.getIdReclamo() + "/responder")
                            .header("Authorization", "Bearer " + jwtAdmin)
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(objectMapper.writeValueAsString(Map.of(
                                    "respuesta", "Atendido por Administración: tienes derecho a 20 kg en bodega sin costo (Prueba)."
                            ))))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.estado").value("ATENDIDO"));
        }

        // =========================================================================
        // 5. COMPRA ONLINE (CLIENTE NUEVO) + VENTA POS (VENDEDOR NUEVO) + EMBARQUE QR
        // =========================================================================
        List<Viaje> viajesActivos = viajeRepository.findAllByOrderByFechaHoraSalidaAsc().stream()
                .filter(v -> !"CANCELADO".equalsIgnoreCase(v.getEstado()) && !"FINALIZADO".equalsIgnoreCase(v.getEstado()))
                .toList();
        assertFalse(viajesActivos.isEmpty(), "Deben existir salidas activas para probar ventas");
        Integer idViajePrueba = viajesActivos.get(0).getIdViaje();

        // Consultar mapa de asientos real para elegir asientos libres sin colisión
        MvcResult resMapa = mockMvc.perform(get("/api/catalogo/viajes/" + idViajePrueba + "/asientos")
                        .header("Authorization", "Bearer " + jwtCliente))
                .andExpect(status().isOk())
                .andReturn();
        JsonNode nodoMapa = objectMapper.readTree(resMapa.getResponse().getContentAsString());
        Set<Integer> ocupados = Set.copyOf(objectMapper.convertValue(
                nodoMapa.get("asientosOcupados"),
                objectMapper.getTypeFactory().constructCollectionType(List.class, Integer.class)));

        List<Integer> libres = java.util.stream.IntStream.rangeClosed(1, 64)
                .filter(n -> !ocupados.contains(n))
                .boxed()
                .collect(Collectors.toList());

        // Verificar si el cliente nuevo ya tiene su compra de prueba creada
        MvcResult resMisCompras = mockMvc.perform(get("/api/cliente/mis-compras")
                        .header("Authorization", "Bearer " + jwtCliente))
                .andExpect(status().isOk())
                .andReturn();
        JsonNode misComprasArr = objectMapper.readTree(resMisCompras.getResponse().getContentAsString());

        if (misComprasArr.isEmpty() && libres.size() >= 3) {
            int asientoWeb = libres.get(0);
            int asientoPosPagado = libres.get(1);
            int asientoPosAnular = libres.get(2);

            // A) Reserva temporal 15 min + validación de cupón + compra Web con Factura RUC
            MvcResult resReserva = mockMvc.perform(post("/api/cliente/reservas")
                            .header("Authorization", "Bearer " + jwtCliente)
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(objectMapper.writeValueAsString(Map.of(
                                    "idViaje", idViajePrueba,
                                    "asientos", List.of(asientoWeb)
                            ))))
                    .andExpect(status().isOk())
                    .andReturn();
            int idReserva = objectMapper.readTree(resReserva.getResponse().getContentAsString()).get("idReserva").asInt();

            mockMvc.perform(get("/api/catalogo/cupones/validar").param("codigo", "PRUEBA20"))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.codigo").value("PRUEBA20"));

            MvcResult resCompraWeb = mockMvc.perform(post("/api/cliente/compras")
                            .header("Authorization", "Bearer " + jwtCliente)
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(objectMapper.writeValueAsString(Map.ofEntries(
                                    Map.entry("idReservaExistente", idReserva),
                                    Map.entry("idViaje", idViajePrueba),
                                    Map.entry("tipoComprobante", "FACTURA"),
                                    Map.entry("rucFactura", "20556677881"),
                                    Map.entry("razonSocialFactura", "INVERSIONES ROJAS (PRUEBA) S.A.C."),
                                    Map.entry("compradorNombre", "INVERSIONES ROJAS (PRUEBA) S.A.C."),
                                    Map.entry("compradorTipoDoc", "RUC"),
                                    Map.entry("compradorDocumento", "20556677881"),
                                    Map.entry("compradorCorreo", correoClienteNuevo),
                                    Map.entry("compradorTelefono", "999888111"),
                                    Map.entry("metodoPago", "TARJETA"),
                                    Map.entry("codigoCupon", "PRUEBA20"),
                                    Map.entry("pasajeros", List.of(Map.of(
                                            "numeroAsiento", asientoWeb,
                                            "tipoDocumento", "DNI",
                                            "numeroDocumento", "76543219",
                                            "nombre", "Piero",
                                            "apellido", "Rojas (Nuevo)",
                                            "correo", correoClienteNuevo,
                                            "telefono", "999888111"
                                    )))
                            ))))
                    .andExpect(status().isCreated())
                    .andExpect(jsonPath("$.boletos[0].codigoQr").exists())
                    .andReturn();

            String codigoBoletoWeb = objectMapper.readTree(resCompraWeb.getResponse().getContentAsString())
                    .get("boletos").get(0).get("codigoBoleto").asText();

            // B) El VENDEDOR "(Nuevo)" inicia sesión, vende en POS y solicita una anulación
            String jwtVendedorNuevo = iniciarSesionYObtenerJwt(correoVendedorNuevo, "Prueba123!");

            mockMvc.perform(post("/api/vendedor/ventas")
                            .header("Authorization", "Bearer " + jwtVendedorNuevo)
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(objectMapper.writeValueAsString(Map.of(
                                    "idViaje", idViajePrueba,
                                    "tipoComprobante", "BOLETA",
                                    "compradorNombre", "Camila Vega (Prueba POS)",
                                    "compradorTipoDoc", "DNI",
                                    "compradorDocumento", "71223344",
                                    "metodoPago", "EFECTIVO",
                                    "pasajeros", List.of(Map.of(
                                            "numeroAsiento", asientoPosPagado,
                                            "tipoDocumento", "DNI",
                                            "numeroDocumento", "71223344",
                                            "nombre", "Camila",
                                            "apellido", "Vega (Prueba POS)",
                                            "telefono", "988112233"
                                    ))
                            ))))
                    .andExpect(status().isCreated());

            MvcResult resVentaAnulable = mockMvc.perform(post("/api/vendedor/ventas")
                            .header("Authorization", "Bearer " + jwtVendedorNuevo)
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(objectMapper.writeValueAsString(Map.of(
                                    "idViaje", idViajePrueba,
                                    "tipoComprobante", "BOLETA",
                                    "compradorNombre", "Jorge Luna (Prueba Anulación)",
                                    "compradorTipoDoc", "DNI",
                                    "compradorDocumento", "70998877",
                                    "metodoPago", "YAPE",
                                    "pasajeros", List.of(Map.of(
                                            "numeroAsiento", asientoPosAnular,
                                            "tipoDocumento", "DNI",
                                            "numeroDocumento", "70998877",
                                            "nombre", "Jorge",
                                            "apellido", "Luna (Prueba Anulación)"
                                    ))
                            ))))
                    .andExpect(status().isCreated())
                    .andReturn();
            int idVentaAnular = objectMapper.readTree(resVentaAnulable.getResponse().getContentAsString()).get("idVenta").asInt();

            // Vendedor solicita anulación
            mockMvc.perform(post("/api/vendedor/ventas/" + idVentaAnular + "/solicitar-anulacion")
                            .header("Authorization", "Bearer " + jwtVendedorNuevo)
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(objectMapper.writeValueAsString(Map.of(
                                    "motivo", "Pasajero solicitó cambio de ruta en ventanilla (Prueba E2E)"
                            ))))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.estadoPago").value("ANULACION_SOLICITADA"));

            // Admin aprueba la anulación -> libera asiento y registra en Bitácora de Auditoría
            mockMvc.perform(post("/api/admin/ventas/" + idVentaAnular + "/anular")
                            .header("Authorization", "Bearer " + jwtAdmin)
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(objectMapper.writeValueAsString(Map.of(
                                    "motivo", "Aprobación administrativa de anulación con auditoría (Prueba E2E)"
                            ))))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.estadoPago").value("ANULADO"));

            // C) Inspector EMBARQUE verifica el código QR del nuevo cliente y registra ABORDADO
            String jwtEmbarque = iniciarSesionYObtenerJwt("embarque@urbanride.pe", "Embarque123!");
            mockMvc.perform(post("/api/embarque/abordaje/validar")
                            .header("Authorization", "Bearer " + jwtEmbarque)
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(objectMapper.writeValueAsString(Map.of(
                                    "idViaje", idViajePrueba,
                                    "codigoEntrada", codigoBoletoWeb,
                                    "documentoPasajero", ""
                            ))))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.boleto.estadoAbordaje").value("ABORDADO"));
        }

        // =========================================================================
        // 5B. POBLAR 5 PASAJEROS PENDIENTES DE ABORDAR EN VIAJE #6 (LIMA -> HUANCAYO)
        //     PARA PROBAR EL EFECTO SWIPE EN MANIFIESTO DEL BUS
        // =========================================================================
        viajeRepository.findById(6).ifPresent(viaje6 -> {
            try {
                String jwtVendedorSwipe = iniciarSesionYObtenerJwt(correoVendedorNuevo, "Prueba123!");
                String jwtEmbSwipe = iniciarSesionYObtenerJwt("embarque@urbanride.pe", "Embarque123!");
                MvcResult resMan6 = mockMvc.perform(get("/api/embarque/viajes/6/manifiesto")
                                .header("Authorization", "Bearer " + jwtEmbSwipe))
                        .andExpect(status().isOk())
                        .andReturn();
                int pendientes6 = objectMapper.readTree(resMan6.getResponse().getContentAsString())
                        .get("pendientesAbordar").asInt();

                if (pendientes6 < 4) {
                    MvcResult resMapa6 = mockMvc.perform(get("/api/catalogo/viajes/6/asientos")
                                    .header("Authorization", "Bearer " + jwtVendedorSwipe))
                            .andExpect(status().isOk())
                            .andReturn();
                    Set<Integer> ocupados6 = Set.copyOf(objectMapper.convertValue(
                            objectMapper.readTree(resMapa6.getResponse().getContentAsString()).get("asientosOcupados"),
                            objectMapper.getTypeFactory().constructCollectionType(List.class, Integer.class)));
                    List<Integer> libres6 = java.util.stream.IntStream.rangeClosed(13, 40)
                            .filter(n -> !ocupados6.contains(n))
                            .limit(5)
                            .boxed()
                            .toList();

                    String[][] demoPasajeros = {
                            {"Luciana", "Flores (Prueba)", "74112233"},
                            {"Diego", "Salazar (Prueba)", "74223344"},
                            {"Sofía", "Herrera (Prueba)", "74334455"},
                            {"Mateo", "Cruz (Prueba)", "74445566"},
                            {"Andrea", "Navarro (Prueba)", "74556677"}
                    };

                    if (libres6.size() == 5) {
                        List<Map<String, Object>> listaPasajeros = new java.util.ArrayList<>();
                        for (int i = 0; i < 5; i++) {
                            listaPasajeros.add(Map.of(
                                    "numeroAsiento", libres6.get(i),
                                    "tipoDocumento", "DNI",
                                    "numeroDocumento", demoPasajeros[i][2],
                                    "nombre", demoPasajeros[i][0],
                                    "apellido", demoPasajeros[i][1],
                                    "telefono", "98765432" + i
                            ));
                        }
                        mockMvc.perform(post("/api/vendedor/ventas")
                                        .header("Authorization", "Bearer " + jwtVendedorSwipe)
                                        .contentType(MediaType.APPLICATION_JSON)
                                        .content(objectMapper.writeValueAsString(Map.of(
                                                "idViaje", 6,
                                                "tipoComprobante", "BOLETA",
                                                "compradorNombre", "Grupo Excursión Huancayo (Prueba)",
                                                "compradorTipoDoc", "DNI",
                                                "compradorDocumento", "74112233",
                                                "metodoPago", "YAPE",
                                                "pasajeros", listaPasajeros
                                        ))))
                                .andExpect(status().isCreated());
                    }
                }
            } catch (Exception e) {
                throw new RuntimeException(e);
            }
        });

        // =========================================================================
        // 6. VERIFICACIÓN DE MANIFIESTO DEL BUS, REGLA DE AUDITORÍA OBLIGATORIA Y DASHBOARD
        // =========================================================================
        String jwtEmbarqueCheck = iniciarSesionYObtenerJwt("embarque@urbanride.pe", "Embarque123!");
        mockMvc.perform(get("/api/embarque/viajes/" + idViajePrueba + "/manifiesto")
                        .header("Authorization", "Bearer " + jwtEmbarqueCheck))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.pasajeros").isArray())
                .andExpect(jsonPath("$.totalPasajeros").isNumber());

        // Verificar que Admin NO puede dar de baja sin motivo de auditoría
        Integer idBusCheck = busRepository.findAll().get(0).getIdBus();
        mockMvc.perform(patch("/api/admin/buses/" + idBusCheck + "/estado")
                        .header("Authorization", "Bearer " + jwtAdmin)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "estado", "Mantenimiento",
                                "motivo", ""
                        ))))
                .andExpect(status().isBadRequest());

        mockMvc.perform(get("/api/admin/dashboard").header("Authorization", "Bearer " + jwtAdmin))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.ventasConfirmadas").isNumber());

        mockMvc.perform(get("/api/admin/auditoria").header("Authorization", "Bearer " + jwtAdmin))
                .andExpect(status().isOk());

        assertTrue(auditoriaLogRepository.count() >= 5, "La bitácora de auditoría en PostgreSQL debe contener todos los eventos ejecutados");
    }

    private String iniciarSesionYObtenerJwt(String correo, String contrasena) throws Exception {
        MvcResult res = mockMvc.perform(post("/api/auth/login")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "correo", correo,
                                "contrasena", contrasena
                        ))))
                .andExpect(status().isOk())
                .andReturn();
        return objectMapper.readTree(res.getResponse().getContentAsString()).get("token").asText();
    }
}
