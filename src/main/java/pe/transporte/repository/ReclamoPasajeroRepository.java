package pe.transporte.repository;

import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.stereotype.Repository;
import pe.transporte.model.ReclamoPasajero;

import java.util.List;
import java.util.Optional;

@Repository
public interface ReclamoPasajeroRepository extends JpaRepository<ReclamoPasajero, Integer> {
    List<ReclamoPasajero> findAllByOrderByFechaRegistroDesc();
    Optional<ReclamoPasajero> findByNumeroTicketIgnoreCase(String numeroTicket);
}
