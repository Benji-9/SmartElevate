package com.smartelevate.elevator.dto;

import io.swagger.v3.oas.annotations.media.Schema;
import java.util.List;

@Schema(description = "Edificio con su rango de pisos y sus núcleos")
public record BuildingResponse(
        @Schema(requiredMode = Schema.RequiredMode.REQUIRED, example = "LIMA") String code,
        @Schema(requiredMode = Schema.RequiredMode.REQUIRED, example = "Lima") String name,
        @Schema(requiredMode = Schema.RequiredMode.REQUIRED, example = "-4") int minFloor,
        @Schema(requiredMode = Schema.RequiredMode.REQUIRED, example = "10") int maxFloor,
        @Schema(requiredMode = Schema.RequiredMode.REQUIRED, description = "Núcleos del edificio, ordenados por código")
        List<CoreResponse> cores,
        @Schema(requiredMode = Schema.RequiredMode.REQUIRED, example = "4", description = "Los pisos 1 a este valor "
                + "no se pueden elegir de destino si quedan a este valor de pisos o menos del origen (van por "
                + "escalera), salvo movilidad reducida")
        int lowFloorsThreshold) {

    public record CoreResponse(
            @Schema(requiredMode = Schema.RequiredMode.REQUIRED, example = "L3") String code,
            @Schema(requiredMode = Schema.RequiredMode.REQUIRED, example = "Lima 3") String name) {
    }
}
