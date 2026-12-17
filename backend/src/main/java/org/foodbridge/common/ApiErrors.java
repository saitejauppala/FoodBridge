package org.foodbridge.common;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.JsonMappingException;
import jakarta.servlet.http.*;
import java.io.IOException;
import org.springframework.http.*;
import org.springframework.web.bind.MethodArgumentNotValidException;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.servlet.NoHandlerFoundException;
import org.springframework.web.servlet.resource.NoResourceFoundException;
import org.springframework.web.ErrorResponse;

import static org.foodbridge.common.Failure.*;

@RestControllerAdvice
public class ApiErrors {
    private final ObjectMapper json;
    public ApiErrors(ObjectMapper json) { this.json = json; }

    public void write(HttpServletRequest req, HttpServletResponse res, Failure error) throws IOException {
        res.setStatus(error.status);
        res.setContentType(MediaType.APPLICATION_JSON_VALUE);
        if (error.retry > 0) res.setHeader("Retry-After", Long.toString(error.retry));
        if (error.status == 401) res.setHeader("WWW-Authenticate", "Bearer");
        json.writeValue(res.getOutputStream(), error.problem((String)req.getAttribute("traceId")));
    }

    @ExceptionHandler(Exception.class)
    void handle(HttpServletRequest req, HttpServletResponse res, Exception ex) throws IOException {
        Failure error;
        if (ex instanceof Failure f) error = f;
        else if (ex instanceof MethodArgumentNotValidException validation) {
            var field = validation.getBindingResult().getFieldError();
            error = bad(field == null ? "body" : field.getField(), "Check this value.");
        } else if (ex instanceof NoResourceFoundException || ex instanceof NoHandlerFoundException) {
            error = missing();
        } else if (ex instanceof org.springframework.http.converter.HttpMessageNotReadableException) {
            String field = "body";
            if (ex.getCause() instanceof JsonMappingException mapping && !mapping.getPath().isEmpty()) {
                var name = mapping.getPath().getFirst().getFieldName();
                if (name != null && name.matches("[a-zA-Z]{1,40}")) field = name;
            }
            error = bad(field, "Check the JSON fields, types and required values.");
        } else if (ex instanceof ErrorResponse response && response.getStatusCode().is4xxClientError()) {
            error = bad("request", "Check the method, parameters, headers and request body.");
        } else error = unexpected();
        write(req, res, error);
    }
}
