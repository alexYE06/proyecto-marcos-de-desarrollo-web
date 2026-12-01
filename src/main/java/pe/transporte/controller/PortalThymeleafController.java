package pe.transporte.controller;

import org.springframework.stereotype.Controller;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.ui.Model;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.ModelAttribute;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.servlet.mvc.support.RedirectAttributes;
import pe.transporte.dto.ReclamoFormDto;
import pe.transporte.model.ReclamoPasajero;
import pe.transporte.model.Terminal;
import pe.transporte.model.Viaje;
import pe.transporte.repository.BusRepository;
import pe.transporte.repository.ReclamoPasajeroRepository;
import pe.transporte.service.AuditoriaService;
import pe.transporte.service.CatalogoViajeService;

import java.security.SecureRandom;
import java.time.LocalDateTime;
import java.time.format.DateTimeFormatter;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * Controlador MVC con motor de plantillas Thymeleaf (SSR) para:
 * 1) Portada principal (/)
 * 2) Cartelera Digital de Salidas en Vivo (/cartelera)
 * 3) Libro de Reclamaciones y Atención al Pasajero con procesamiento de formulario POST (/reclamos)
 */
@Controller
public class PortalThymeleafController {

    private static final DateTimeFormatter FMT_HORA = DateTimeFormatter.ofPattern("dd/MM/yyyy HH:mm");
    private static final SecureRandom RANDOM = new SecureRandom();

    private final CatalogoViajeService catalogoViajeService;
    private final BusRepository busRepository;
    private final ReclamoPasajeroRepository reclamoRepository;
    private final AuditoriaService auditoriaService;

    public PortalThymeleafController(CatalogoViajeService catalogoViajeService,
                                     BusRepository busRepository,
                                     ReclamoPasajeroRepository reclamoRepository,
                                     AuditoriaService auditoriaService) {
        this.catalogoViajeService = catalogoViajeService;
        this.busRepository = busRepository;
        this.reclamoRepository = reclamoRepository;
        this.auditoriaService = auditoriaService;
    }

    @GetMapping({"/", "/inicio", "/index.html"})
    public String mostrarPortadaPrincipal(Model model) {
        List<Terminal> terminales = catalogoViajeService.listarTerminalesActivos();
        Map<String, Terminal> porCiudad = new LinkedHashMap<>();
        for (Terminal t : terminales) {
            porCiudad.putIfAbsent(t.getCiudad(), t);
        }

        List<Viaje> proximos = catalogoViajeService.buscarViajes(null, null, null, false);
        long busesActivos = busRepository.findAll().stream()
                .filter(b -> "Activo".equalsIgnoreCase(b.getEstado()))
                .count();

        model.addAttribute("terminalesUnicos", porCiudad.values());
        model.addAttribute("totalTerminales", terminales.size());
        model.addAttribute("totalBusesActivos", busesActivos);
        model.addAttribute("totalSalidasProgramadas", proximos.size());
        model.addAttribute("horaServidor", LocalDateTime.now().format(FMT_HORA));
        return "index";
    }

    @GetMapping("/cartelera")
    public String mostrarCarteleraEnVivo(
            @RequestParam(required = false) String origen,
            Model model) {
        List<Terminal> terminales = catalogoViajeService.listarTerminalesActivos();
        List<String> ciudades = terminales.stream().map(Terminal::getCiudad).distinct().toList();
        List<Viaje> salidas = catalogoViajeService.buscarViajes(origen, null, null, true);

        model.addAttribute("ciudades", ciudades);
        model.addAttribute("origenSeleccionado", origen != null ? origen : "");
        model.addAttribute("salidas", salidas);
        model.addAttribute("actualizadoEn", LocalDateTime.now().format(FMT_HORA));
        model.addAttribute("horaServidor", LocalDateTime.now().format(FMT_HORA));
        return "cartelera";
    }

    @GetMapping("/reclamos")
    public String mostrarLibroReclamaciones(
            @RequestParam(required = false) String ticket,
            Model model) {
        if (!model.containsAttribute("reclamoForm")) {
            model.addAttribute("reclamoForm", new ReclamoFormDto());
        }
        if (ticket != null && !ticket.isBlank()) {
            model.addAttribute("ticketBuscado", ticket.trim().toUpperCase());
            reclamoRepository.findByNumeroTicketIgnoreCase(ticket.trim())
                    .ifPresent(r -> model.addAttribute("reclamoEncontrado", r));
        }
        model.addAttribute("ultimosReclamos", reclamoRepository.findAllByOrderByFechaRegistroDesc().stream().limit(8).toList());
        model.addAttribute("horaServidor", LocalDateTime.now().format(FMT_HORA));
        return "reclamos";
    }

    @PostMapping("/reclamos/registrar")
    @Transactional
    public String procesarFormularioReclamo(
            @ModelAttribute("reclamoForm") ReclamoFormDto form,
            Model model,
            RedirectAttributes redirectAttributes) {
        if (form.getNombreCompleto() == null || form.getNombreCompleto().trim().isEmpty()
                || form.getDocumento() == null || form.getDocumento().trim().isEmpty()
                || form.getCorreo() == null || !form.getCorreo().contains("@")
                || form.getDetalle() == null || form.getDetalle().trim().length() < 8) {
            model.addAttribute("errorValidacion",
                    "Completa nombre, documento, un correo válido y el detalle (mínimo 8 caracteres).");
            model.addAttribute("ultimosReclamos", reclamoRepository.findAllByOrderByFechaRegistroDesc().stream().limit(8).toList());
            model.addAttribute("horaServidor", LocalDateTime.now().format(FMT_HORA));
            return "reclamos";
        }

        String codigoTicket = "REC-" + (100000 + RANDOM.nextInt(900000));
        ReclamoPasajero entidad = new ReclamoPasajero();
        entidad.setNumeroTicket(codigoTicket);
        entidad.setNombreCompleto(form.getNombreCompleto().trim());
        entidad.setDocumento(form.getDocumento().trim());
        entidad.setCorreo(form.getCorreo().trim());
        entidad.setTelefono(form.getTelefono() != null && !form.getTelefono().isBlank() ? form.getTelefono().trim() : null);
        entidad.setCodigoReserva(form.getCodigoReserva() != null && !form.getCodigoReserva().isBlank() ? form.getCodigoReserva().trim().toUpperCase() : null);
        entidad.setTipoIncidencia(form.getTipoIncidencia() != null && !form.getTipoIncidencia().isBlank() ? form.getTipoIncidencia().trim().toUpperCase() : "CONSULTA");
        entidad.setDetalle(form.getDetalle().trim());
        entidad.setEstado("PENDIENTE");
        entidad.setFechaRegistro(LocalDateTime.now());

        ReclamoPasajero guardado = reclamoRepository.saveAndFlush(entidad);
        if (auditoriaService != null) {
            auditoriaService.registrar(
                    null,
                    "ATENCION",
                    "REGISTRAR_RECLAMO",
                    "ReclamoPasajero",
                    guardado.getNumeroTicket(),
                    "Formulario Thymeleaf registró " + guardado.getTipoIncidencia() + " de " + guardado.getNombreCompleto() + ".",
                    null
            );
        }

        redirectAttributes.addFlashAttribute("ticketGenerado", guardado.getNumeroTicket());
        return "redirect:/reclamos?ticket=" + guardado.getNumeroTicket();
    }
}
