FROM node:20-bookworm-slim AS build
WORKDIR /app
ARG VITE_API_URL=http://localhost:3000/api
ENV VITE_API_URL=$VITE_API_URL
COPY package.json package-lock.json ./
COPY customer/package.json ./customer/package.json
RUN npm ci --workspace customer --include-workspace-root=false
COPY customer ./customer
COPY client/src/assets/park-plaza-logo.png ./customer/public/logo.png
WORKDIR /app/customer
RUN npm run build

FROM nginx:1.27-alpine
COPY customer/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/customer/dist /usr/share/nginx/html
EXPOSE 80
