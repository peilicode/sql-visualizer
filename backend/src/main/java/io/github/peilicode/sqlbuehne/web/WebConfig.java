package io.github.peilicode.sqlbuehne.web;

import io.github.peilicode.sqlbuehne.AppProperties;
import java.nio.file.Path;
import org.springframework.context.annotation.Configuration;
import org.springframework.http.CacheControl;
import org.springframework.web.servlet.config.annotation.ResourceHandlerRegistry;
import org.springframework.web.servlet.config.annotation.ViewControllerRegistry;
import org.springframework.web.servlet.config.annotation.WebMvcConfigurer;

/** Serves the frontend folder as static files (same origin as the API). */
@Configuration
public class WebConfig implements WebMvcConfigurer {

    private final AppProperties props;

    public WebConfig(AppProperties props) {
        this.props = props;
    }

    @Override
    public void addResourceHandlers(ResourceHandlerRegistry registry) {
        String dir = Path.of(props.frontendDir()).toAbsolutePath().normalize().toUri().toString();
        // no-cache: the browser revalidates every file (304 if unchanged), so an update is never mixed with
        // old cached JavaScript modules.
        registry.addResourceHandler("/**").addResourceLocations(dir.endsWith("/") ? dir : dir + "/")
                .setCacheControl(CacheControl.noCache());
    }

    @Override
    public void addViewControllers(ViewControllerRegistry registry) {
        registry.addViewController("/").setViewName("forward:/index.html");
    }
}
