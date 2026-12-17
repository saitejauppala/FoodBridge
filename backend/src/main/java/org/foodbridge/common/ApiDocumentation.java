package org.foodbridge.common;

import java.io.IOException;

import io.swagger.v3.core.util.Yaml;
import io.swagger.v3.oas.models.OpenAPI;
import io.swagger.v3.oas.models.Paths;
import org.springdoc.core.customizers.OpenApiCustomizer;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.*;
import org.springframework.core.io.ClassPathResource;

@Configuration
@ConditionalOnProperty(name="springdoc.api-docs.enabled",havingValue="true")
class ApiDocumentation {
    // Use Spring's actual operations. Enrich each with the contract's closed schemas, role variants and errors.
    @Bean
    OpenApiCustomizer foodBridgeContract() throws IOException {
        OpenAPI contract;
        try (var stream = new ClassPathResource("FoodBridge-OpenAPI.yaml").getInputStream()) {
            contract = Yaml.mapper().readValue(stream,OpenAPI.class);
        }
        return generated -> {
            var paths = new Paths();
            generated.getPaths().forEach((full,item) -> {
                if (!full.startsWith("/api/")) throw new IllegalStateException("Unexpected API mapping " + full);
                String path = full.substring(4);
                var expected = contract.getPaths().get(path);
                if (expected == null || !expected.readOperationsMap().keySet().equals(item.readOperationsMap().keySet()))
                    throw new IllegalStateException("Unexpected HTTP mapping " + full);
                item.readOperationsMap().forEach((method,op) -> {
                    var spec = expected.readOperationsMap().get(method);
                    if (!spec.getOperationId().equals(op.getOperationId()))
                        throw new IllegalStateException("Operation mismatch " + full);
                    op.setParameters(spec.getParameters());
                    op.setRequestBody(spec.getRequestBody());
                    op.setResponses(spec.getResponses());
                    op.setSecurity(spec.getSecurity());
                    op.setSummary(spec.getSummary());
                    op.setDescription(spec.getDescription());
                    op.setTags(spec.getTags());
                    op.setExtensions(spec.getExtensions());
                });
                paths.put(path,item);
            });
            if (!paths.keySet().equals(contract.getPaths().keySet()))
                throw new IllegalStateException("Missing controller mappings");
            generated.setPaths(paths);
            generated.setComponents(contract.getComponents());
            generated.setInfo(contract.getInfo());
            generated.setOpenapi(contract.getOpenapi());
            generated.setServers(contract.getServers());
            generated.setTags(contract.getTags());
            generated.setSecurity(contract.getSecurity());
        };
    }
}
